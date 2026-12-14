import { normalize, type SlackRawMessage } from "@t3tools/comm-slack";
import {
  type Item,
  type ItemError,
  type ItemExternalRef,
  type ItemId,
  type ItemReplyAction,
  ItemThreadError,
  ITEM_UNDO_SEND_MS,
  type SlackError,
  type SlackThreadContext,
  type SlackThreadMessage,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as ItemService from "../../items/ItemService.ts";
import { nextItemStatus } from "../../items/itemLifecycle.ts";
import * as ItemIntake from "../ItemIntake.ts";
import type { IntakeConversation } from "../prompts/conversation.ts";
import * as SlackConnection from "./SlackConnection.ts";
import * as SlackIntake from "./SlackIntake.ts";

type SlackRef = Extract<ItemExternalRef, { readonly type: "slack" }>;

/** Slack reply Items: made from accepted messages, sent and undone as me, closed when I answer. */
export class SlackReplies extends Context.Service<
  SlackReplies,
  {
    /** The Item's Slack conversation as it is now. */
    readonly threadContext: (
      id: ItemId,
    ) => Effect.Effect<SlackThreadContext, ItemError | SlackError>;
    /** The conversation around any message in the connected workspace. */
    readonly threadAt: (ref: {
      readonly channel: string;
      readonly ts: string;
      readonly threadTs?: string | undefined;
    }) => Effect.Effect<
      SlackThreadContext & { readonly sample: boolean },
      ItemThreadError | SlackError
    >;
    readonly act: (id: ItemId, action: ItemReplyAction) => Effect.Effect<Item, ItemError>;
  }
>()("t3/comms/slack/SlackReplies") {}

// The model reads the newest part of a long thread.
const CONVERSATION_LIMIT = 20;
const SIGNAL_CONCURRENCY = 4;
const OPEN_STATUSES = ["working", "needs_you", "snoozed"] as const;

const threadError = (detail: string) => (cause: unknown) =>
  new ItemThreadError({
    detail: cause instanceof Error && cause.message ? `${detail}: ${cause.message}` : detail,
  });

const isDm = (channel: string) => channel.startsWith("D");
const rootOf = (ref: { readonly ts: string; readonly threadTs?: string | undefined }) =>
  ref.threadTs ?? ref.ts;
const isoOf = (ts: string) => DateTime.formatIso(DateTime.makeUnsafe(Number(ts) * 1000));

const slackRefOf = (item: Item) =>
  item.externalRef?.type === "slack"
    ? Effect.succeed(item.externalRef)
    : Effect.fail(new ItemThreadError({ detail: "This Item is not from Slack." }));

const make = Effect.gen(function* () {
  const connection = yield* SlackConnection.SlackConnection;
  const intake = yield* SlackIntake.SlackIntake;
  const itemIntake = yield* ItemIntake.ItemIntake;
  const items = yield* ItemService.ItemService;
  // Sending and my own replies arriving both close Items; one at a time keeps them apart.
  const closing = yield* Semaphore.make(1);
  const names = new Map<string, string | null>();

  const requireSession = connection.session.pipe(
    Effect.filterOrFail(
      (session) => session !== null,
      () => new ItemThreadError({ detail: "Slack is not connected." }),
    ),
  );

  const cachedName = <E>(
    key: string,
    lookup: Effect.Effect<string | null, E>,
  ): Effect.Effect<string | null> =>
    names.has(key)
      ? Effect.succeed(names.get(key) ?? null)
      : lookup.pipe(
          Effect.orElseSucceed(() => null),
          Effect.tap((name) => Effect.sync(() => names.set(key, name))),
        );

  const whereOf = (session: SlackIntake.SlackSession, channel: string) =>
    isDm(channel)
      ? Effect.succeed(null)
      : cachedName(`channel:${channel}`, session.transport.conversationName(channel)).pipe(
          Effect.map((name) => `#${name ?? channel}`),
        );

  const authorOf = (session: SlackIntake.SlackSession, user: string | null) =>
    user === null
      ? Effect.succeed("Slack")
      : cachedName(`user:${user}`, session.transport.userName(user)).pipe(
          Effect.map((name) => name ?? user),
        );

  const resolveMentions = Effect.fn("SlackReplies.resolveMentions")(function* (
    session: SlackIntake.SlackSession,
    text: string,
  ) {
    let resolved = text;
    for (const [mention, user] of text.matchAll(/<@([A-Z0-9]+)>/g)) {
      resolved = resolved.replace(mention, `@${yield* authorOf(session, user ?? null)}`);
    }
    return resolved;
  });

  const toThreadMessage = Effect.fn("SlackReplies.toThreadMessage")(function* (
    session: SlackIntake.SlackSession,
    raw: SlackRawMessage,
  ) {
    const message = normalize(raw);
    if (message === null) return null;
    const mine = message.user === session.identity.userId;
    return {
      ts: message.ts,
      author: mine ? session.identity.user : yield* authorOf(session, message.user),
      at: isoOf(message.ts),
      text: yield* resolveMentions(session, message.text),
      files: (raw.files ?? []).flatMap((file) => (file.name === undefined ? [] : [file.name])),
      mine,
    } satisfies SlackThreadMessage;
  });

  const readThread = Effect.fn("SlackReplies.readThread")(function* (
    session: SlackIntake.SlackSession,
    channel: string,
    root: string,
  ) {
    const raw = yield* session.transport
      .replies(channel, root)
      .pipe(Effect.mapError(SlackIntake.slackError));
    const messages = yield* Effect.forEach(raw, (message) => toThreadMessage(session, message));
    return messages.filter((message) => message !== null);
  });

  const conversationOf = Effect.fn("SlackReplies.conversationOf")(function* (
    session: SlackIntake.SlackSession,
    ref: { readonly channel: string; readonly ts: string; readonly threadTs?: string | undefined },
  ) {
    const thread = yield* readThread(session, ref.channel, rootOf(ref)).pipe(
      Effect.mapError(threadError("Could not read the Slack thread")),
    );
    const where = yield* whereOf(session, ref.channel);
    const dmWith = thread.find((message) => !message.mine)?.author;
    return {
      source: "Slack",
      where: where ?? (dmWith === undefined ? "a direct message" : `a DM with ${dmWith}`),
      me: session.identity.user,
      messages: thread.slice(-CONVERSATION_LIMIT),
    } satisfies IntakeConversation;
  });

  const threadAt: SlackReplies["Service"]["threadAt"] = Effect.fn("SlackReplies.threadAt")(
    function* (ref) {
      const session = yield* requireSession;
      const messages = yield* readThread(session, ref.channel, rootOf(ref));
      const permalink = yield* session.transport
        .permalink(ref.channel, ref.ts)
        .pipe(Effect.orElseSucceed(() => null));
      return {
        where: yield* whereOf(session, ref.channel),
        permalink,
        messages,
        sample: session.transport.mode === "stub",
      };
    },
  );

  const threadContext: SlackReplies["Service"]["threadContext"] = Effect.fn(
    "SlackReplies.threadContext",
  )(function* (id) {
    const { item } = yield* items.get(id);
    const ref = yield* slackRefOf(item);
    const { where, permalink, messages } = yield* threadAt(ref);
    return { where, permalink: ref.permalink ?? permalink, messages };
  });

  const openRepliesIn = (channel: string, matches: (ref: SlackRef) => boolean) =>
    items
      .list({ statuses: OPEN_STATUSES, limit: 500 })
      .pipe(
        Effect.map((open) =>
          open.filter(
            (item) =>
              item.kind === "reply" &&
              item.externalRef?.type === "slack" &&
              item.externalRef.channel === channel &&
              matches(item.externalRef),
          ),
        ),
      );

  const onAccepted = Effect.fn("SlackReplies.onAccepted")(function* (
    message: SlackIntake.SlackIntakeSignal["message"],
  ) {
    const session = yield* requireSession;
    const sample = session.transport.mode === "stub";
    const root = rootOf({ ts: message.ts, threadTs: message.threadTs ?? undefined });
    const read = yield* conversationOf(session, {
      channel: message.channel,
      ts: message.ts,
      threadTs: message.threadTs ?? undefined,
    });
    // The conversation ends at this message, which a lagging thread read may not have yet.
    const before = read.messages.filter((entry) => Number(entry.ts) < Number(message.ts));
    const self =
      read.messages.find((entry) => entry.ts === message.ts) ??
      (yield* toThreadMessage(session, {
        type: "message",
        channel: message.channel,
        ts: message.ts,
        user: message.user ?? undefined,
        text: message.text,
        thread_ts: message.threadTs ?? undefined,
      }));
    const conversation = { ...read, messages: self === null ? before : [...before, self] };
    const [open] = yield* openRepliesIn(message.channel, (ref) => rootOf(ref) === root);
    if (open !== undefined) {
      // A newer message in a conversation that already has an Item updates its draft instead.
      if (open.status === "needs_you") {
        yield* itemIntake.redraft(open.id, { conversation, sample, instruction: null });
      }
      return;
    }
    const permalink = yield* session.transport
      .permalink(message.channel, message.ts)
      .pipe(Effect.orElseSucceed(() => undefined));
    yield* itemIntake.take({
      source: "slack",
      logRef: `${message.channel}:${message.ts}`,
      who: yield* authorOf(session, message.user),
      where: yield* whereOf(session, message.channel),
      externalRef: {
        type: "slack",
        teamId: session.identity.teamId,
        channel: message.channel,
        ts: message.ts,
        ...(message.threadTs === null ? {} : { threadTs: message.threadTs }),
        ...(permalink === undefined ? {} : { permalink }),
      },
      conversation,
      sample,
    });
  });

  // A reply of mine in the thread, or anything I write later in a DM, answers it.
  const onReplied = Effect.fn("SlackReplies.onReplied")(function* (
    message: SlackIntake.SlackIntakeSignal["message"],
  ) {
    const answered = yield* openRepliesIn(message.channel, (ref) =>
      message.threadTs === null
        ? isDm(message.channel) && ref.threadTs === undefined && Number(message.ts) > Number(ref.ts)
        : rootOf(ref) === message.threadTs,
    );
    yield* Effect.forEach(
      answered,
      (item) =>
        items
          .transition(item.id, { type: "complete", outcome: "Handled in Slack." }, "system")
          .pipe(Effect.ignore),
      { discard: true },
    );
  }, closing.withPermits(1));

  const send = Effect.fn("SlackReplies.send")(function* (item: Item, ref: SlackRef) {
    yield* nextItemStatus(item.status, "send");
    const text = item.draft?.text.trim() ?? "";
    if (text === "") return yield* new ItemThreadError({ detail: "The draft is empty." });
    const session = yield* requireSession;
    const { ts } = yield* session.transport
      .sendMessage({ channel: ref.channel, text, threadTs: rootOf(ref) })
      .pipe(Effect.mapError(threadError("Slack did not take the reply")));
    const permalink = yield* session.transport
      .permalink(ref.channel, ts)
      .pipe(Effect.orElseSucceed(() => undefined));
    return yield* items.transition(
      item.id,
      {
        type: "send",
        outcome: permalink === undefined ? "Sent in Slack." : `Sent in Slack: ${permalink}`,
        externalRef: {
          ...ref,
          sent: {
            ts,
            at: DateTime.formatIso(yield* DateTime.now),
            ...(permalink === undefined ? {} : { permalink }),
          },
        },
      },
      "user",
    );
  });

  const undoSend = Effect.fn("SlackReplies.undoSend")(function* (item: Item, ref: SlackRef) {
    yield* nextItemStatus(item.status, "undoSend");
    const { sent, ...unsent } = ref;
    if (sent === undefined) return yield* new ItemThreadError({ detail: "Nothing was sent." });
    const elapsed = DateTime.toEpochMillis(yield* DateTime.now) - Date.parse(sent.at);
    if (elapsed > ITEM_UNDO_SEND_MS) {
      return yield* new ItemThreadError({ detail: "It's too late to undo; delete it in Slack." });
    }
    const session = yield* requireSession;
    yield* session.transport
      .deleteMessage(ref.channel, sent.ts)
      .pipe(Effect.mapError(threadError("Slack did not delete the reply")));
    return yield* items.transition(item.id, { type: "undoSend", externalRef: unsent }, "user");
  });

  const redraft = Effect.fn("SlackReplies.redraft")(function* (
    item: Item,
    ref: SlackRef,
    instruction: string,
  ) {
    if (item.status !== "needs_you") {
      return yield* new ItemThreadError({
        detail: "Only a draft waiting on you can be redrafted.",
      });
    }
    const session = yield* requireSession;
    return yield* itemIntake.redraft(item.id, {
      conversation: yield* conversationOf(session, ref),
      sample: session.transport.mode === "stub",
      instruction: instruction.trim() === "" ? null : instruction.trim(),
    });
  });

  const act: SlackReplies["Service"]["act"] = Effect.fn("SlackReplies.act")(function* (id, action) {
    yield* Effect.annotateCurrentSpan({ "item.id": id, "item.action": action.type });
    const run = Effect.gen(function* () {
      const { item } = yield* items.get(id);
      const ref = yield* slackRefOf(item);
      switch (action.type) {
        case "send":
          return yield* send(item, ref);
        case "undoSend":
          return yield* undoSend(item, ref);
        case "redraft":
          return yield* redraft(item, ref, action.instruction);
      }
    });
    return yield* action.type === "redraft" ? run : closing.withPermits(1)(run);
  });

  yield* (yield* intake.subscribe).pipe(
    Stream.mapEffect(
      (signal) =>
        (signal.kind === "accepted" ? onAccepted(signal.message) : onReplied(signal.message)).pipe(
          Effect.catch((error) => Effect.logWarning("slack signal not handled", error)),
        ),
      { concurrency: SIGNAL_CONCURRENCY, unordered: true },
    ),
    Stream.runDrain,
    Effect.forkScoped,
  );

  return SlackReplies.of({ threadContext, threadAt, act });
});

export const layer = Layer.effect(SlackReplies, make).pipe(Layer.provideMerge(ItemIntake.layer));
