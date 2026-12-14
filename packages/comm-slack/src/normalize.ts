import * as Schema from "effect/Schema";

const optionalString = Schema.optional(Schema.String);

/** A message as the Events API, `conversations.history` or `search.messages` sends it. */
export const SlackRawMessage = Schema.Struct({
  type: optionalString,
  subtype: optionalString,
  channel: optionalString,
  channel_type: optionalString,
  user: optionalString,
  bot_id: optionalString,
  text: optionalString,
  ts: optionalString,
  thread_ts: optionalString,
  files: Schema.optional(Schema.Array(Schema.Struct({ name: optionalString }))),
  message: Schema.optional(Schema.Struct({ user: optionalString, thread_ts: optionalString })),
});
export type SlackRawMessage = typeof SlackRawMessage.Type;

export type SlackChannelKind = "im" | "mpim" | "channel" | "group";

export interface NormalizedSlackMessage {
  readonly channel: string;
  readonly kind: SlackChannelKind;
  readonly ts: string;
  /** The thread's parent ts when this is a reply; null for a top-level message. */
  readonly threadTs: string | null;
  readonly user: string | null;
  readonly text: string;
  readonly subtype: string | null;
  readonly bot: boolean;
}

const KINDS = new Set<string>(["im", "mpim", "channel", "group"]);

const kindFromId = (channel: string): SlackChannelKind => {
  if (channel.startsWith("D")) return "im";
  if (channel.startsWith("G")) return "group";
  return "channel";
};

/** Null when the event isn't a message in a conversation. */
export const normalize = (raw: SlackRawMessage): NormalizedSlackMessage | null => {
  if (raw.type !== undefined && raw.type !== "message") return null;
  if (raw.channel === undefined || raw.ts === undefined) return null;
  const threadTs = raw.thread_ts ?? raw.message?.thread_ts;
  return {
    channel: raw.channel,
    kind:
      raw.channel_type !== undefined && KINDS.has(raw.channel_type)
        ? (raw.channel_type as SlackChannelKind)
        : kindFromId(raw.channel),
    ts: raw.ts,
    threadTs: threadTs !== undefined && threadTs !== raw.ts ? threadTs : null,
    user: raw.user ?? raw.message?.user ?? null,
    text: raw.text ?? "",
    subtype: raw.subtype ?? null,
    bot: raw.bot_id !== undefined || raw.subtype === "bot_message",
  };
};

export type SlackAcceptReason = "dm" | "group_dm" | "mention" | "thread" | "watched_channel";
export type SlackDropReason =
  | "bot"
  | "join"
  | "edit"
  | "deleted"
  | "subtype"
  | "own_message"
  | "not_watched";

export type SlackDecision =
  | { readonly decision: "accepted"; readonly reason: SlackAcceptReason }
  | { readonly decision: "dropped"; readonly reason: SlackDropReason };

export interface SlackFilterContext {
  readonly me: string;
  readonly watchChannels: ReadonlySet<string>;
  /** `channel:threadTs` for every thread I've posted in. */
  readonly myThreads: ReadonlySet<string>;
}

const JOIN_SUBTYPES = new Set(["channel_join", "channel_leave", "group_join", "group_leave"]);
// Subtypes that are still a person writing something.
const MESSAGE_SUBTYPES = new Set(["file_share", "thread_broadcast", "me_message"]);

export const threadKey = (channel: string, threadTs: string) => `${channel}:${threadTs}`;

const drop = (reason: SlackDropReason): SlackDecision => ({ decision: "dropped", reason });
const accept = (reason: SlackAcceptReason): SlackDecision => ({ decision: "accepted", reason });

/** Watch scope v1: DMs, group DMs, mentions of me, threads I'm in, and allowlisted channels. */
export const classify = (message: NormalizedSlackMessage, context: SlackFilterContext) => {
  if (message.bot) return drop("bot");
  if (message.subtype !== null) {
    if (JOIN_SUBTYPES.has(message.subtype)) return drop("join");
    if (message.subtype === "message_changed") return drop("edit");
    if (message.subtype === "message_deleted") return drop("deleted");
    if (!MESSAGE_SUBTYPES.has(message.subtype)) return drop("subtype");
  }
  if (message.user === context.me) return drop("own_message");
  if (message.kind === "im") return accept("dm");
  if (message.kind === "mpim") return accept("group_dm");
  if (message.text.includes(`<@${context.me}>`)) return accept("mention");
  if (
    message.threadTs !== null &&
    context.myThreads.has(threadKey(message.channel, message.threadTs))
  )
    return accept("thread");
  if (context.watchChannels.has(message.channel)) return accept("watched_channel");
  return drop("not_watched");
};
