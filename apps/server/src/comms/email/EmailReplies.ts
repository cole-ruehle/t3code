import {
  buildReply,
  displayName,
  type EmailMessage,
  replyRecipients,
  splitQuoted,
} from "@t3tools/comm-email";
import {
  type EmailError,
  type EmailThreadContext,
  type Item,
  type ItemError,
  type ItemExternalRef,
  type ItemId,
  type ItemReplyAction,
  ItemThreadError,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as KeyedLock from "@t3tools/shared/KeyedLock";

import * as HandledDatabase from "../../handled/HandledDatabase.ts";
import * as ItemService from "../../items/ItemService.ts";
import { nextItemStatus } from "../../items/itemLifecycle.ts";
import * as ItemIntake from "../ItemIntake.ts";
import type { IntakeConversation } from "../prompts/conversation.ts";
import * as EmailConnection from "./EmailConnection.ts";
import * as EmailIntake from "./EmailIntake.ts";

type EmailRef = Extract<ItemExternalRef, { readonly type: "email" }>;

/** Email reply Items: drafted from accepted mail, mirrored as Gmail drafts, sent in-thread as me. */
export class EmailReplies extends Context.Service<
  EmailReplies,
  {
    /** The Item's email thread as the mailbox has it now. */
    readonly threadContext: (
      id: ItemId,
    ) => Effect.Effect<EmailThreadContext, ItemError | EmailError>;
    /** Any thread in the connected mailbox, and whether it is the sample inbox. */
    readonly threadAt: (
      threadId: string,
    ) => Effect.Effect<
      EmailThreadContext & { readonly sample: boolean },
      ItemThreadError | EmailError
    >;
    readonly act: (id: ItemId, action: ItemReplyAction) => Effect.Effect<Item, ItemError>;
    /** Writes the Item's draft to its mailbox draft now; returns that draft's id. */
    readonly syncDraft: (id: ItemId) => Effect.Effect<string, ItemError>;
  }
>()("t3/comms/email/EmailReplies") {}

// The model reads the newest part of a long thread.
const CONVERSATION_LIMIT = 20;
const SIGNAL_CONCURRENCY = 4;
const MIRROR_CONCURRENCY = 4;
const OPEN_STATUSES = ["working", "needs_you", "snoozed"] as const;
const SOURCE_NAME = "Gmail";

const threadError = (detail: string) => (cause: unknown) =>
  new ItemThreadError({
    detail: cause instanceof Error && cause.message ? `${detail}: ${cause.message}` : detail,
  });

const emailRefOf = (item: Item) =>
  item.externalRef?.type === "email"
    ? Effect.succeed(item.externalRef)
    : Effect.fail(new ItemThreadError({ detail: "This Item is not from email." }));

const make = Effect.gen(function* () {
  const { sql } = yield* HandledDatabase.HandledDatabase;
  const connection = yield* EmailConnection.EmailConnection;
  const intake = yield* EmailIntake.EmailIntake;
  const itemIntake = yield* ItemIntake.ItemIntake;
  const items = yield* ItemService.ItemService;
  // Sending and my own replies arriving both close Items; one at a time keeps them apart.
  const closing = yield* Semaphore.make(1);
  const draftLocks = yield* KeyedLock.make<string>();

  const requireSession = connection.session.pipe(
    Effect.filterOrFail(
      (session) => session !== null,
      () => new ItemThreadError({ detail: "Email is not connected." }),
    ),
  );

  const isMine = (session: EmailIntake.EmailSession, message: EmailMessage) =>
    message.labels.includes("SENT") ||
    message.from.email.toLowerCase() === session.address.toLowerCase();

  const readThread = (session: EmailIntake.EmailSession, threadId: string) =>
    session.provider
      .getThread(threadId)
      .pipe(
        Effect.map((thread) =>
          thread.messages.filter((message) => !message.labels.includes("DRAFT")),
        ),
      );

  const conversationOf = Effect.fn("EmailReplies.conversationOf")(function* (
    session: EmailIntake.EmailSession,
    threadId: string,
  ) {
    const messages = yield* readThread(session, threadId).pipe(
      Effect.mapError(threadError("Could not read the email thread")),
    );
    const subject = messages.at(-1)?.subject ?? "";
    return {
      source: SOURCE_NAME,
      where: subject === "" ? "an email thread" : `the email thread "${subject}"`,
      me: session.address,
      messages: messages.slice(-CONVERSATION_LIMIT).map((message) => ({
        author: isMine(session, message) ? session.address : displayName(message.from),
        at: message.at,
        text: splitQuoted(message.text).body,
        files: message.attachments,
        mine: isMine(session, message),
      })),
    } satisfies IntakeConversation;
  });

  const threadAt: EmailReplies["Service"]["threadAt"] = Effect.fn("EmailReplies.threadAt")(
    function* (threadId) {
      const session = yield* requireSession;
      const messages = yield* readThread(session, threadId).pipe(
        Effect.mapError(EmailIntake.emailError),
      );
      return {
        sample: session.provider.mode === "stub",
        subject: messages.at(-1)?.subject ?? "",
        permalink:
          session.provider.mode === "gmail"
            ? `https://mail.google.com/mail/u/${encodeURIComponent(session.address)}/#all/${threadId}`
            : null,
        messages: messages.map((message) => {
          const { body, quoted } = splitQuoted(message.text);
          return {
            id: message.id,
            from: message.from,
            to: message.to,
            cc: message.cc,
            at: message.at,
            text: body,
            quoted,
            attachments: message.attachments,
            mine: isMine(session, message),
          };
        }),
      };
    },
  );

  const threadContext: EmailReplies["Service"]["threadContext"] = Effect.fn(
    "EmailReplies.threadContext",
  )(function* (id) {
    const { item } = yield* items.get(id);
    const { subject, permalink, messages } = yield* threadAt((yield* emailRefOf(item)).threadId);
    return { subject, permalink, messages };
  });

  const openRepliesIn = (threadId: string) =>
    items
      .list({ statuses: OPEN_STATUSES, limit: 500 })
      .pipe(
        Effect.map((open) =>
          open.filter(
            (item) =>
              item.kind === "reply" &&
              item.externalRef?.type === "email" &&
              item.externalRef.threadId === threadId,
          ),
        ),
      );

  /** A reply-all to the newest message that isn't mine, threaded under it. */
  const replyRaw = Effect.fn("EmailReplies.replyRaw")(function* (
    session: EmailIntake.EmailSession,
    ref: EmailRef,
    text: string,
  ) {
    const messages = yield* readThread(session, ref.threadId);
    const answered = messages.findLast((message) => !isMine(session, message)) ?? messages.at(-1);
    if (answered === undefined) {
      return yield* new ItemThreadError({ detail: "The email thread is empty." });
    }
    return buildReply({
      ...replyRecipients(answered, session.address),
      subject: answered.subject,
      inReplyTo: answered.messageId,
      references: answered.references,
      text,
    });
  });

  const syncDraft: EmailReplies["Service"]["syncDraft"] = (id) =>
    draftLocks.withLock(
      id,
      Effect.gen(function* () {
        const { item } = yield* items.get(id);
        const ref = yield* emailRefOf(item);
        const draft = item.draft;
        if (draft === null || draft.text.trim() === "") {
          return yield* new ItemThreadError({ detail: "The draft is empty." });
        }
        const rows = yield* sql<{ draftId: string; revision: number }>`
          SELECT draft_id AS "draftId", revision FROM email_drafts WHERE item_id = ${id}
        `;
        const mirrored = rows[0];
        if (mirrored !== undefined && mirrored.revision >= draft.revision) return mirrored.draftId;
        const session = yield* requireSession;
        const raw = yield* replyRaw(session, ref, draft.text);
        const draftId =
          mirrored === undefined
            ? (yield* session.provider.createDraft(ref.threadId, raw)).draftId
            : yield* session.provider.updateDraft(mirrored.draftId, ref.threadId, raw).pipe(
                Effect.as(mirrored.draftId),
                // Deleted or sent in Gmail meanwhile: start a new one.
                Effect.catchIf(
                  (error) => error.code === "not_found",
                  () =>
                    session.provider
                      .createDraft(ref.threadId, raw)
                      .pipe(Effect.map((created) => created.draftId)),
                ),
              );
        yield* sql`
          INSERT INTO email_drafts (item_id, draft_id, revision) VALUES (${id}, ${draftId}, ${draft.revision})
          ON CONFLICT (item_id) DO UPDATE SET draft_id = excluded.draft_id, revision = excluded.revision
        `;
        return draftId;
      }).pipe(
        Effect.catchTags({
          EmailApiError: threadError("Gmail did not take the draft"),
          SqlError: threadError("The draft mirror could not be saved"),
        }),
        Effect.withSpan("EmailReplies.syncDraft", { attributes: { "item.id": id } }),
      ),
    );

  const onAccepted = Effect.fn("EmailReplies.onAccepted")(function* (message: EmailMessage) {
    const session = yield* requireSession;
    const sample = session.provider.mode === "stub";
    const conversation = yield* conversationOf(session, message.threadId);
    const [open] = yield* openRepliesIn(message.threadId);
    if (open !== undefined) {
      // A newer message in a thread that already has an Item updates its draft instead.
      if (open.status === "needs_you") {
        yield* itemIntake.redraft(open.id, { conversation, sample, instruction: null });
      }
      return;
    }
    yield* itemIntake.take({
      source: "email",
      logRef: message.id,
      who: displayName(message.from),
      where: message.subject === "" ? null : message.subject,
      headline: message.subject,
      externalRef: {
        type: "email",
        account: session.address,
        threadId: message.threadId,
        messageId: message.id,
      },
      conversation,
      sample,
    });
  });

  // Anything I send in the thread, from Gmail or my phone, answers it.
  const onReplied = Effect.fn("EmailReplies.onReplied")(function* (message: EmailMessage) {
    const answered = yield* openRepliesIn(message.threadId);
    yield* Effect.forEach(
      answered,
      (item) =>
        items
          .transition(item.id, { type: "complete", outcome: "Handled in Gmail." }, "system")
          .pipe(Effect.ignore),
      { discard: true },
    );
  }, closing.withPermits(1));

  const send = Effect.fn("EmailReplies.send")(function* (item: Item, ref: EmailRef) {
    yield* nextItemStatus(item.status, "send");
    const draftId = yield* syncDraft(item.id);
    const session = yield* requireSession;
    yield* session.provider
      .sendDraft(draftId)
      .pipe(Effect.mapError(threadError("Gmail did not send the reply")));
    yield* sql`DELETE FROM email_drafts WHERE item_id = ${item.id}`.pipe(Effect.ignore);
    return yield* items.transition(
      item.id,
      { type: "send", outcome: "Sent in Gmail.", externalRef: ref },
      "user",
    );
  });

  const redraft = Effect.fn("EmailReplies.redraft")(function* (
    item: Item,
    ref: EmailRef,
    instruction: string,
  ) {
    if (item.status !== "needs_you") {
      return yield* new ItemThreadError({
        detail: "Only a draft waiting on you can be redrafted.",
      });
    }
    const session = yield* requireSession;
    return yield* itemIntake.redraft(item.id, {
      conversation: yield* conversationOf(session, ref.threadId),
      sample: session.provider.mode === "stub",
      instruction: instruction.trim() === "" ? null : instruction.trim(),
    });
  });

  const act: EmailReplies["Service"]["act"] = Effect.fn("EmailReplies.act")(function* (id, action) {
    yield* Effect.annotateCurrentSpan({ "item.id": id, "item.action": action.type });
    const run = Effect.gen(function* () {
      const { item } = yield* items.get(id);
      const ref = yield* emailRefOf(item);
      switch (action.type) {
        case "send":
          return yield* send(item, ref);
        case "undoSend":
          return yield* new ItemThreadError({ detail: "Gmail can't unsend an email." });
        case "redraft":
          return yield* redraft(item, ref, action.instruction);
      }
    });
    return yield* action.type === "redraft" ? run : closing.withPermits(1)(run);
  });

  yield* (yield* intake.subscribe).pipe(
    Stream.filter((signal) => signal.kind !== "invite"),
    Stream.mapEffect(
      (signal) =>
        (signal.kind === "accepted" ? onAccepted(signal.message) : onReplied(signal.message)).pipe(
          Effect.catch((error) => Effect.logWarning("email signal not handled", error)),
        ),
      { concurrency: SIGNAL_CONCURRENCY, unordered: true },
    ),
    Stream.runDrain,
    Effect.forkScoped,
  );

  // Every draft change (triage, redraft, an agent's proposal, my edits) reaches the mailbox draft.
  yield* items.subscribe().pipe(
    Stream.flatMap((event) =>
      Stream.fromIterable(
        event.type === "upserted" &&
          event.item.externalRef?.type === "email" &&
          event.item.hasDraft &&
          event.item.status === "needs_you"
          ? [event.item.id]
          : [],
      ),
    ),
    Stream.mapEffect(
      (id) =>
        syncDraft(id).pipe(
          Effect.catch((error) => Effect.logWarning("email draft not mirrored", error)),
        ),
      { concurrency: MIRROR_CONCURRENCY, unordered: true },
    ),
    Stream.runDrain,
    Effect.catch((error) => Effect.logWarning("email draft mirroring stopped", error)),
    Effect.forkScoped,
  );

  return EmailReplies.of({ threadContext, threadAt, act, syncDraft });
});

export const layer = Layer.effect(EmailReplies, make).pipe(Layer.provideMerge(ItemIntake.layer));
