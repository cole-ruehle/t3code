import {
  buildCalendarResponse,
  buildInviteCounter,
  buildInviteReply,
  displayName,
  type EmailMessage,
  type Invite,
  type InviteResponse,
  parseInvite,
  partstatOf,
} from "@t3tools/comm-email";
import {
  type EmailInviteContext,
  type InvitePartstat,
  type Item,
  type ItemError,
  type ItemExternalRef,
  type ItemId,
  type ItemInviteAction,
  ItemStorageError,
  ItemThreadError,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as HandledDatabase from "../../handled/HandledDatabase.ts";
import * as ItemService from "../../items/ItemService.ts";
import { nextItemStatus } from "../../items/itemLifecycle.ts";
import * as EmailConnection from "./EmailConnection.ts";
import * as EmailIntake from "./EmailIntake.ts";

/** Meeting invites by email: invite Items, my iCalendar answers, and the organizer's changes. */
export class InviteService extends Context.Service<
  InviteService,
  {
    /** The invite Item's meeting, with the invites I accepted that overlap it. */
    readonly context: (id: ItemId) => Effect.Effect<EmailInviteContext, ItemError>;
    readonly act: (id: ItemId, action: ItemInviteAction) => Effect.Effect<Item, ItemError>;
  }
>()("t3/comms/email/InviteService") {}

interface InviteRow {
  readonly uid: string;
  readonly itemId: ItemId;
  readonly account: string;
  readonly threadId: string;
  readonly messageId: string;
  readonly start: string;
  readonly end: string;
  readonly partstat: string;
  readonly sequence: number;
  readonly cancelled: number;
  readonly ics: string;
}

const CANCELLED_OUTCOME = "Cancelled by organizer";

const RESPONSES = {
  accept: { partstat: "ACCEPTED", subject: "Accepted", outcome: "Accepted." },
  tentative: { partstat: "TENTATIVE", subject: "Tentatively accepted", outcome: "Maybe." },
  decline: { partstat: "DECLINED", subject: "Declined", outcome: "Declined." },
} as const satisfies Record<string, { partstat: InviteResponse; subject: string; outcome: string }>;

const PARTSTATS: ReadonlyArray<InvitePartstat> = ["ACCEPTED", "TENTATIVE", "DECLINED"];
const toPartstat = (value: string): InvitePartstat =>
  PARTSTATS.find((partstat) => partstat === value) ?? "NEEDS-ACTION";

// The server's zone stands in for mine in text the organizer reads.
const RANGE_FORMAT = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});
const formatRange = (start: string, end: string) =>
  RANGE_FORMAT.formatRange(Date.parse(start), Date.parse(end));

const refOf = (row: Omit<InviteRow, "itemId">): ItemExternalRef => ({
  type: "email",
  account: row.account,
  threadId: row.threadId,
  messageId: row.messageId,
  invite: {
    uid: row.uid,
    start: row.start,
    end: row.end,
    partstat: toPartstat(row.partstat),
    ...(row.cancelled ? { cancelled: true } : {}),
  },
});

const organizerName = (invite: Invite, message: EmailMessage) =>
  invite.organizer === null
    ? displayName(message.from)
    : (invite.organizer.name ?? invite.organizer.email);

const threadError = (detail: string) => () => new ItemThreadError({ detail });

const make = Effect.gen(function* () {
  const { sql } = yield* HandledDatabase.HandledDatabase;
  const connection = yield* EmailConnection.EmailConnection;
  const intake = yield* EmailIntake.EmailIntake;
  const items = yield* ItemService.ItemService;
  // An organizer's update and my answer both rewrite the row; one at a time keeps it whole.
  const writer = yield* Semaphore.make(1);

  const selectRows = sql`
    SELECT uid, item_id AS "itemId", account, thread_id AS "threadId", message_id AS "messageId",
      start_at AS "start", end_at AS "end", partstat, sequence, cancelled, ics
    FROM invites
  `;

  const requireSession = connection.session.pipe(
    Effect.filterOrFail((session) => session !== null, threadError("Email is not connected.")),
  );

  const rowOf = Effect.fn("InviteService.rowOf")(function* (id: ItemId) {
    const [row] = yield* sql<InviteRow>`${selectRows} WHERE item_id = ${id}`;
    if (row === undefined)
      return yield* new ItemThreadError({ detail: "This Item is not an invite." });
    const invite = parseInvite(row.ics);
    if (invite === null) return yield* new ItemThreadError({ detail: "The invite can't be read." });
    return { row, invite };
  });

  const onInvite = Effect.fn("InviteService.onInvite")(function* (
    message: EmailMessage,
    invite: Invite,
  ) {
    const session = yield* requireSession;
    const [row] = yield* sql<InviteRow>`${selectRows} WHERE uid = ${invite.uid}`;
    if (invite.method === "CANCEL") {
      if (row === undefined || row.cancelled) return;
      const cancelled = { ...row, cancelled: 1, sequence: Math.max(row.sequence, invite.sequence) };
      yield* sql`
        UPDATE invites SET cancelled = 1, sequence = ${cancelled.sequence} WHERE uid = ${row.uid}
      `;
      yield* items.transition(
        row.itemId,
        { type: "cancel", outcome: CANCELLED_OUTCOME, externalRef: refOf(cancelled) },
        "system",
      );
      return;
    }
    // Organizers re-send an unchanged invite (same SEQUENCE) when someone else is added.
    if (row !== undefined && invite.sequence <= row.sequence && !row.cancelled) return;
    const next: Omit<InviteRow, "itemId"> = {
      uid: invite.uid,
      account: session.address,
      threadId: message.threadId,
      messageId: message.id,
      start: invite.start,
      end: invite.end,
      partstat: partstatOf(invite, session.address),
      sequence: invite.sequence,
      cancelled: 0,
      ics: message.calendar ?? "",
    };
    const title = ItemService.clipTitle(invite.summary || message.subject || "Meeting");
    const who = organizerName(invite, message);
    if (row === undefined) {
      const item = yield* items.create(
        {
          kind: "invite",
          source: "email",
          status: "needs_you",
          title,
          need: `${who} invited you.`,
          externalRef: refOf(next),
        },
        "system",
      );
      yield* sql`
        INSERT INTO invites (uid, item_id, account, thread_id, message_id, start_at, end_at,
          partstat, sequence, cancelled, ics)
        VALUES (${next.uid}, ${item.id}, ${next.account}, ${next.threadId}, ${next.messageId},
          ${next.start}, ${next.end}, ${next.partstat}, ${next.sequence}, 0, ${next.ics})
      `;
      return;
    }
    yield* sql`
      UPDATE invites SET thread_id = ${next.threadId}, message_id = ${next.messageId},
        start_at = ${next.start}, end_at = ${next.end}, partstat = ${next.partstat},
        sequence = ${next.sequence}, cancelled = 0, ics = ${next.ics}
      WHERE uid = ${row.uid}
    `;
    yield* items.transition(
      row.itemId,
      {
        type: "reschedule",
        title,
        need: `${who} changed this meeting.`,
        externalRef: refOf(next),
      },
      "system",
    );
  }, writer.withPermits(1));

  const respond = Effect.fn("InviteService.respond")(function* (
    item: Item,
    row: InviteRow,
    invite: Invite,
    action: Exclude<ItemInviteAction, { readonly type: "draftPrepNotes" }>,
  ) {
    yield* nextItemStatus(item.status, "respond");
    if (row.cancelled) {
      return yield* new ItemThreadError({ detail: "The organizer cancelled this meeting." });
    }
    if (invite.organizer === null) {
      return yield* new ItemThreadError({ detail: "The invite names no organizer to answer." });
    }
    const session = yield* requireSession;
    const answered = yield* session.provider.getMessage(row.messageId);
    const now = DateTime.formatIso(yield* DateTime.now);
    const note = action.note?.trim() || undefined;
    const message =
      action.type === "proposeTime"
        ? {
            method: "COUNTER" as const,
            ics: buildInviteCounter(invite, session.address, action, { now, note }),
            subject: `New time proposed: ${invite.summary}`,
            lead: `Could we move "${invite.summary}" to ${formatRange(action.start, action.end)}?`,
            partstat: row.partstat,
            outcome: `Proposed ${formatRange(action.start, action.end)}.`,
          }
        : {
            method: "REPLY" as const,
            ics: buildInviteReply(invite, session.address, RESPONSES[action.type].partstat, {
              now,
              note,
            }),
            subject: `${RESPONSES[action.type].subject}: ${invite.summary}`,
            lead: `${RESPONSES[action.type].subject}: ${invite.summary}`,
            partstat: RESPONSES[action.type].partstat,
            outcome: RESPONSES[action.type].outcome,
          };
    yield* session.provider.replyToInvite(
      row.threadId,
      buildCalendarResponse({
        to: [invite.organizer],
        cc: [],
        subject: message.subject,
        inReplyTo: answered.messageId,
        references: answered.references,
        text: note === undefined ? message.lead : `${message.lead}\n\n${note}`,
        ics: message.ics,
        method: message.method,
      }),
    );
    yield* sql`UPDATE invites SET partstat = ${message.partstat} WHERE uid = ${row.uid}`;
    return yield* items.transition(
      item.id,
      {
        type: "respond",
        outcome: message.outcome,
        externalRef: refOf({ ...row, partstat: message.partstat }),
      },
      "user",
    );
  });

  // Prep runs only when I start it, the same as any task that came from mail.
  const prepNotes = Effect.fn("InviteService.prepNotes")(function* (
    item: Item,
    row: InviteRow,
    invite: Invite,
  ) {
    const others = invite.attendees
      .filter((attendee) => attendee.email !== row.account.toLowerCase())
      .map((attendee) => attendee.name ?? attendee.email);
    const task = yield* items.create(
      {
        kind: "task",
        source: "email",
        status: "needs_you",
        title: ItemService.clipTitle(`Prep notes: ${invite.summary}`),
        need: [
          `Draft prep notes for "${invite.summary}" (${formatRange(invite.start, invite.end)})`,
          others.length === 0 ? "" : ` with ${others.join(", ")}`,
          ".",
        ].join(""),
        externalRef: {
          type: "email",
          account: row.account,
          threadId: row.threadId,
          messageId: row.messageId,
        },
      },
      "user",
    );
    yield* items.note(item.id, "draftPrepNotes", `Filed "${task.title}".`, "user");
    return task;
  });

  const act: InviteService["Service"]["act"] = Effect.fn("InviteService.act")(
    function* (id, action) {
      yield* Effect.annotateCurrentSpan({ "item.id": id, "item.action": action.type });
      return yield* Effect.gen(function* () {
        const { item } = yield* items.get(id);
        const { row, invite } = yield* rowOf(id);
        return action.type === "draftPrepNotes"
          ? yield* prepNotes(item, row, invite)
          : yield* respond(item, row, invite, action);
      }).pipe(
        writer.withPermits(1),
        Effect.catchTags({
          SqlError: (cause) => Effect.fail(new ItemStorageError({ operation: "answer", cause })),
          EmailApiError: threadError("Gmail did not send the response"),
        }),
      );
    },
  );

  const context: InviteService["Service"]["context"] = Effect.fn("InviteService.context")(
    function* (id) {
      const { row, invite } = yield* rowOf(id);
      const conflicts = row.cancelled
        ? []
        : yield* sql<EmailInviteContext["conflicts"][number]>`
            SELECT invites.item_id AS "itemId", items.title, start_at AS "start", end_at AS "end"
            FROM invites JOIN items ON items.id = invites.item_id
            WHERE invites.partstat = 'ACCEPTED' AND invites.cancelled = 0
              AND invites.uid != ${row.uid}
              AND invites.start_at < ${row.end} AND invites.end_at > ${row.start}
            ORDER BY invites.start_at
          `;
      return {
        summary: invite.summary,
        start: invite.start,
        end: invite.end,
        allDay: invite.allDay,
        recurring: invite.recurring,
        location: invite.location,
        conferenceUrl: invite.conferenceUrl,
        organizer: invite.organizer,
        attendees: invite.attendees,
        partstat: toPartstat(row.partstat),
        cancelled: row.cancelled !== 0,
        conflicts,
      };
    },
    Effect.catchTags({
      SqlError: (cause) => Effect.fail(new ItemStorageError({ operation: "read", cause })),
    }),
  );

  yield* (yield* intake.subscribe).pipe(
    Stream.runForEach((signal) =>
      signal.kind === "invite"
        ? onInvite(signal.message, signal.invite).pipe(
            Effect.catch((error) => Effect.logWarning("invite not taken in", error)),
          )
        : Effect.void,
    ),
    Effect.forkScoped,
  );

  return InviteService.of({ context, act });
});

export const layer = Layer.effect(InviteService, make);
