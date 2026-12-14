import {
  catchUpMessages,
  classify,
  threadKey,
  type NormalizedSlackMessage,
  type SlackAcceptReason,
  type SlackApiError,
  type SlackIdentity,
  type SlackTransport,
} from "@t3tools/comm-slack";
import { SlackError } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import type * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as HandledDatabase from "../../handled/HandledDatabase.ts";
import * as SourceEventLog from "../SourceEventLog.ts";

export interface SlackSession {
  readonly transport: SlackTransport;
  readonly identity: SlackIdentity;
}

/** What later stages consume: a message that needs me, or a sign I already answered a thread. */
export type SlackIntakeSignal =
  | {
      readonly kind: "accepted";
      readonly teamId: string;
      readonly reason: SlackAcceptReason;
      readonly message: NormalizedSlackMessage;
    }
  | { readonly kind: "replied"; readonly teamId: string; readonly message: NormalizedSlackMessage };

export interface SlackIngestOrigin {
  readonly via: "socket" | "catch-up";
  readonly retryAttempt: number;
}

export class SlackIntake extends Context.Service<
  SlackIntake,
  {
    /** Dedupes, filters and logs one message, then signals it when it needs me. */
    readonly ingest: (
      session: SlackSession,
      message: NormalizedSlackMessage,
      origin: SlackIngestOrigin,
    ) => Effect.Effect<void>;
    /** Takes in everything since the workspace's cursor, then moves the cursor to now. */
    readonly catchUp: (session: SlackSession) => Effect.Effect<void, SlackError>;
    readonly watchChannels: Effect.Effect<ReadonlyArray<string>>;
    readonly setWatchChannels: (channels: ReadonlyArray<string>) => Effect.Effect<void, SlackError>;
    /** Signals from now on, until the scope closes. */
    readonly subscribe: Effect.Effect<Stream.Stream<SlackIntakeSignal>, never, Scope.Scope>;
  }
>()("t3/comms/slack/SlackIntake") {}

const INVALID_TOKEN_CODES = new Set([
  "invalid_auth",
  "not_authed",
  "token_revoked",
  "token_expired",
  "account_inactive",
  "missing_scope",
]);

export const slackError = (cause: SlackApiError) =>
  new SlackError({
    reason: INVALID_TOKEN_CODES.has(cause.code) ? "invalid-token" : "failed",
    detail: cause.message,
    cause,
  });

const storageError = (cause: unknown) =>
  new SlackError({ reason: "failed", detail: "Slack state could not be saved.", cause });

// A first catch-up reaches back an hour; later ones overlap the cursor so nothing slips between.
const FIRST_CATCH_UP_SECONDS = 3_600;
const OVERLAP_SECONDS = 120;
const SEEN_RETENTION_DAYS = 30;
const THREAD_RETENTION_DAYS = 90;

const isChannel = (message: NormalizedSlackMessage) =>
  message.kind === "channel" || message.kind === "group";

const make = Effect.gen(function* () {
  const { sql } = yield* HandledDatabase.HandledDatabase;
  const log = yield* SourceEventLog.SourceEventLog;
  const signals = yield* PubSub.unbounded<SlackIntakeSignal>();
  const catchUpLock = yield* Semaphore.make(1);
  const names = new Map<string, string | null>();

  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));
  const daysAgoIso = (days: number) =>
    DateTime.now.pipe(Effect.map((now) => DateTime.formatIso(DateTime.subtract(now, { days }))));

  yield* sql`DELETE FROM slack_seen WHERE seen_at < ${yield* daysAgoIso(SEEN_RETENTION_DAYS)}`;
  yield* sql`DELETE FROM slack_threads WHERE updated_at < ${yield* daysAgoIso(THREAD_RETENTION_DAYS)}`;
  const watched = yield* sql<{ channel: string }>`SELECT channel FROM slack_watch_channels`;
  const watch = yield* Ref.make(new Set(watched.map((row) => row.channel)));

  const cachedName = (key: string, lookup: Effect.Effect<string | null, SlackApiError>) =>
    names.has(key)
      ? Effect.succeed(names.get(key) ?? null)
      : lookup.pipe(
          Effect.orElseSucceed(() => null),
          Effect.tap((name) => Effect.sync(() => names.set(key, name))),
        );

  const advanceCursor = Effect.fn("SlackIntake.advanceCursor")(function* (
    teamId: string,
    ts: number,
  ) {
    const nowSeconds = (yield* Clock.currentTimeMillis) / 1000;
    const capped = Math.min(ts, nowSeconds).toFixed(6);
    yield* sql`
      INSERT INTO slack_cursor (team_id, ts, updated_at) VALUES (${teamId}, ${capped}, ${yield* nowIso})
      ON CONFLICT (team_id) DO UPDATE SET ts = excluded.ts, updated_at = excluded.updated_at
      WHERE CAST(excluded.ts AS REAL) > CAST(slack_cursor.ts AS REAL)
    `;
  });

  const isMyThread = (message: NormalizedSlackMessage) =>
    message.threadTs === null
      ? Effect.succeed(false)
      : sql<{ found: number }>`
          SELECT 1 AS found FROM slack_threads
          WHERE channel = ${message.channel} AND thread_ts = ${message.threadTs}
        `.pipe(Effect.map((rows) => rows.length > 0));

  const record = Effect.fn("SlackIntake.record")(function* (
    { transport }: SlackSession,
    message: NormalizedSlackMessage,
    decision: "accepted" | "dropped",
    reason: string,
  ) {
    const ref = `${message.channel}:${message.ts}`;
    const who =
      message.user === null
        ? null
        : yield* cachedName(`user:${message.user}`, transport.userName(message.user));
    const where = isChannel(message)
      ? yield* cachedName(`channel:${message.channel}`, transport.conversationName(message.channel))
      : null;
    yield* log.record({
      source: "slack",
      ref,
      decision,
      reason,
      title: who ?? message.user ?? "Slack",
      context: isChannel(message) ? `#${where ?? message.channel}` : null,
      preview: message.text,
    });
    yield* Effect.logDebug("slack message", { ref, decision, reason });
  });

  const ingest = Effect.fn("SlackIntake.ingest")(
    function* (session: SlackSession, message: NormalizedSlackMessage, origin: SlackIngestOrigin) {
      const teamId = session.identity.teamId;
      const fresh = yield* sql<{ ts: string }>`
        INSERT INTO slack_seen (channel, ts, seen_at) VALUES (${message.channel}, ${message.ts}, ${yield* nowIso})
        ON CONFLICT DO NOTHING RETURNING ts
      `;
      if (fresh.length === 0) {
        // Catch-up overlaps the socket on purpose; only Slack's own re-deliveries are worth showing.
        if (origin.retryAttempt > 0) yield* record(session, message, "dropped", "duplicate");
        return;
      }
      const inMyThread = yield* isMyThread(message);
      const result = classify(message, {
        me: session.identity.userId,
        watchChannels: yield* Ref.get(watch),
        myThreads:
          inMyThread && message.threadTs !== null
            ? new Set([threadKey(message.channel, message.threadTs)])
            : new Set(),
      });
      if (result.reason === "own_message") {
        yield* sql`
          INSERT INTO slack_threads (channel, thread_ts, updated_at)
          VALUES (${message.channel}, ${message.threadTs ?? message.ts}, ${yield* nowIso})
          ON CONFLICT DO UPDATE SET updated_at = excluded.updated_at
        `;
        yield* PubSub.publish(signals, { kind: "replied", teamId, message });
      }
      yield* record(session, message, result.decision, result.reason);
      if (result.decision === "accepted") {
        yield* PubSub.publish(signals, {
          kind: "accepted",
          teamId,
          reason: result.reason,
          message,
        });
      }
      yield* advanceCursor(teamId, Number(message.ts));
    },
    Effect.catch((error) => Effect.logWarning("slack message not taken in", error)),
  );

  const catchUp = Effect.fn("SlackIntake.catchUp")(function* (session: SlackSession) {
    const { identity, transport } = session;
    const startedSeconds = (yield* Clock.currentTimeMillis) / 1000;
    const rows = yield* sql<{ ts: string }>`
      SELECT ts FROM slack_cursor WHERE team_id = ${identity.teamId}
    `.pipe(Effect.mapError(storageError));
    const cursor =
      rows[0] === undefined ? startedSeconds - FIRST_CATCH_UP_SECONDS : Number(rows[0].ts);
    const messages = yield* catchUpMessages(transport, {
      me: identity.userId,
      oldest: (cursor - OVERLAP_SECONDS).toFixed(6),
      watchChannels: [...(yield* Ref.get(watch))],
    }).pipe(Effect.mapError(slackError));
    for (const message of messages) {
      yield* ingest(session, message, { via: "catch-up", retryAttempt: 0 });
    }
    yield* advanceCursor(identity.teamId, startedSeconds).pipe(Effect.mapError(storageError));
  }, catchUpLock.withPermits(1));

  const setWatchChannels = Effect.fn("SlackIntake.setWatchChannels")(function* (
    channels: ReadonlyArray<string>,
  ) {
    const next = new Set(channels);
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`DELETE FROM slack_watch_channels`;
          for (const channel of next) {
            yield* sql`INSERT INTO slack_watch_channels (channel) VALUES (${channel})`;
          }
        }),
      )
      .pipe(Effect.mapError(storageError));
    yield* Ref.set(watch, next);
  });

  return SlackIntake.of({
    ingest,
    catchUp,
    watchChannels: Ref.get(watch).pipe(Effect.map((channels) => [...channels])),
    setWatchChannels,
    subscribe: PubSub.subscribe(signals).pipe(Effect.map(Stream.fromSubscription)),
  });
});

export const layer = Layer.effect(SlackIntake, make.pipe(Effect.orDie));
