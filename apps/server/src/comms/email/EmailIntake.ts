import {
  classifyEmail,
  displayName,
  type EmailAcceptReason,
  type EmailApiError,
  type EmailChange,
  type EmailMessage,
  type EmailProvider,
  type Invite,
  parseInvite,
  splitQuoted,
} from "@t3tools/comm-email";
import { EmailError } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as HandledDatabase from "../../handled/HandledDatabase.ts";
import * as SourceEventLog from "../SourceEventLog.ts";

export interface EmailSession {
  readonly provider: EmailProvider;
  readonly address: string;
}

/** What later stages consume: an email that needs me, a meeting invite, or a sign I answered. */
export type EmailIntakeSignal =
  | {
      readonly kind: "accepted";
      readonly reason: EmailAcceptReason;
      readonly message: EmailMessage;
    }
  | { readonly kind: "invite"; readonly message: EmailMessage; readonly invite: Invite }
  | { readonly kind: "replied"; readonly message: EmailMessage };

// Invites skip triage; only REQUEST and CANCEL change a meeting, so replies to mine are dropped.
const INVITE_METHODS = new Set(["REQUEST", "CANCEL"]);

export class EmailIntake extends Context.Service<
  EmailIntake,
  {
    /** Takes in every message added since the mailbox's cursor, then moves the cursor. */
    readonly poll: (session: EmailSession) => Effect.Effect<void, EmailError>;
    /** Starts the mailbox's cursor from now, so connecting doesn't take in old mail. */
    readonly resetCursor: (session: EmailSession) => Effect.Effect<void, EmailError>;
    /** Signals from now on, until the scope closes. */
    readonly subscribe: Effect.Effect<Stream.Stream<EmailIntakeSignal>, never, Scope.Scope>;
  }
>()("t3/comms/email/EmailIntake") {}

export const emailError = (cause: EmailApiError) =>
  new EmailError({
    reason: cause.code === "unauthorized" ? "unauthorized" : "failed",
    detail:
      cause.code === "unauthorized"
        ? "Gmail access was revoked or has expired. Connect again."
        : cause.message,
    cause,
  });

const storageError = (cause: unknown) =>
  new EmailError({ reason: "failed", detail: "Email state could not be saved.", cause });

const make = Effect.gen(function* () {
  const { sql } = yield* HandledDatabase.HandledDatabase;
  const log = yield* SourceEventLog.SourceEventLog;
  const signals = yield* PubSub.unbounded<EmailIntakeSignal>();
  const pollLock = yield* Semaphore.make(1);

  const setCursor = Effect.fn("EmailIntake.setCursor")(function* (
    account: string,
    historyId: string,
  ) {
    const now = DateTime.formatIso(yield* DateTime.now);
    yield* sql`
      INSERT INTO email_cursor (account, history_id, updated_at) VALUES (${account}, ${historyId}, ${now})
      ON CONFLICT (account) DO UPDATE SET history_id = excluded.history_id, updated_at = excluded.updated_at
    `.pipe(Effect.mapError(storageError));
  });

  const restartCursor = Effect.fn("EmailIntake.restartCursor")(function* (session: EmailSession) {
    const { cursor } = yield* session.provider.profile.pipe(Effect.mapError(emailError));
    yield* setCursor(session.address, cursor);
  });

  const ingest = Effect.fn("EmailIntake.ingest")(
    function* (session: EmailSession, change: EmailChange) {
      // Mirrored drafts are added on every save; they are mine and never news.
      if (change.labels.includes("DRAFT")) return;
      const seen = yield* sql<{ found: number }>`
        SELECT 1 AS found FROM source_events WHERE source = 'email' AND ref = ${change.id} LIMIT 1
      `;
      if (seen.length > 0) return;
      const message = yield* session.provider.getMessage(change.id);
      const result = classifyEmail(message, session.address);
      if (result.reason === "draft") return;
      // Calendar mail often comes from notification senders or lands in Updates; it still needs me.
      const invite =
        message.calendar === null || result.reason === "own_message" || result.reason === "spam"
          ? null
          : parseInvite(message.calendar);
      const isInvite = invite !== null && INVITE_METHODS.has(invite.method);
      yield* log.record({
        source: "email",
        ref: message.id,
        ...(invite === null
          ? { decision: result.decision, reason: result.reason }
          : isInvite
            ? { decision: "accepted", reason: "invite" }
            : { decision: "dropped", reason: "calendar_reply" }),
        title: displayName(message.from),
        context: message.subject === "" ? null : message.subject,
        preview: splitQuoted(message.text).body,
      });
      if (invite !== null) {
        if (isInvite) yield* PubSub.publish(signals, { kind: "invite", message, invite });
      } else if (result.reason === "own_message") {
        yield* PubSub.publish(signals, { kind: "replied", message });
      } else if (result.decision === "accepted") {
        yield* PubSub.publish(signals, { kind: "accepted", reason: result.reason, message });
      }
    },
    // One unreadable message (deleted since, say) must not hold up the rest.
    Effect.catch((error) => Effect.logWarning("email not taken in", error)),
  );

  const poll = Effect.fn("EmailIntake.poll")(function* (session: EmailSession) {
    const rows = yield* sql<{ historyId: string }>`
      SELECT history_id AS "historyId" FROM email_cursor WHERE account = ${session.address}
    `.pipe(Effect.mapError(storageError));
    const cursor = rows[0]?.historyId;
    if (cursor === undefined) return yield* restartCursor(session);
    const listed = yield* session.provider.listChanges(cursor).pipe(Effect.result);
    if (listed._tag === "Failure") {
      if (listed.failure.code !== "cursor_expired") return yield* emailError(listed.failure);
      // Gmail keeps about a week of history; after a longer gap, start again from now.
      yield* Effect.logWarning("email cursor expired; resuming from now");
      return yield* restartCursor(session);
    }
    const unique = new Map(listed.success.changes.map((change) => [change.id, change]));
    for (const change of unique.values()) yield* ingest(session, change);
    yield* setCursor(session.address, listed.success.cursor);
  }, pollLock.withPermits(1));

  return EmailIntake.of({
    poll,
    resetCursor: Effect.fn("EmailIntake.resetCursor")(function* (session: EmailSession) {
      yield* restartCursor(session);
    }, pollLock.withPermits(1)),
    subscribe: PubSub.subscribe(signals).pipe(Effect.map(Stream.fromSubscription)),
  });
});

export const layer = Layer.effect(EmailIntake, make);
