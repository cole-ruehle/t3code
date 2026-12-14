import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ItemId } from "./items.ts";

export const SlackSocketState = Schema.Literals(["disconnected", "connecting", "connected"]);
export type SlackSocketState = typeof SlackSocketState.Type;

/** `stub` is the built-in sample workspace, for demos without a real one. */
export const SlackConnectionMode = Schema.Literals(["slack", "stub"]);
export type SlackConnectionMode = typeof SlackConnectionMode.Type;

export const SlackWatchedChannel = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: Schema.NullOr(Schema.String),
});
export type SlackWatchedChannel = typeof SlackWatchedChannel.Type;

export const SlackConnectionStatus = Schema.Struct({
  mode: Schema.NullOr(SlackConnectionMode),
  workspace: Schema.NullOr(
    Schema.Struct({ id: Schema.String, name: Schema.String, url: Schema.String }),
  ),
  me: Schema.NullOr(Schema.Struct({ id: Schema.String, name: Schema.String })),
  socket: SlackSocketState,
  lastCatchUpAt: Schema.NullOr(IsoDateTime),
  /** Why the socket or the last catch-up failed, as Slack reported it. */
  detail: Schema.NullOr(Schema.String),
  watchChannels: Schema.Array(SlackWatchedChannel),
});
export type SlackConnectionStatus = typeof SlackConnectionStatus.Type;

export const SlackConnectInput = Schema.Struct({
  appToken: Schema.String,
  userToken: Schema.String,
  /** `stub` ignores the tokens and connects the sample workspace. */
  mode: Schema.optional(SlackConnectionMode),
});
export type SlackConnectInput = typeof SlackConnectInput.Type;

export const SlackSetWatchInput = Schema.Struct({
  channels: Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(32))).check(
    Schema.isMaxLength(100),
  ),
});
export type SlackSetWatchInput = typeof SlackSetWatchInput.Type;

export const SlackManifest = Schema.Struct({
  /** The app manifest as pretty JSON, to paste into Slack. */
  manifest: Schema.String,
  createAppUrl: Schema.String,
});
export type SlackManifest = typeof SlackManifest.Type;

export const SlackEmptyInput = Schema.Struct({});

/** One message a source took in or dropped. Email logs here too. */
export const SourceEvent = Schema.Struct({
  id: Schema.Int,
  source: Schema.String,
  /** The source's own id for the message, such as `channel:ts` for Slack. */
  ref: Schema.String,
  decision: Schema.Literals(["accepted", "dropped"]),
  reason: Schema.String,
  /** Who sent it. */
  title: Schema.String,
  /** Where, such as `#infra`; null for direct messages. */
  context: Schema.NullOr(Schema.String),
  /** The start of the message, trimmed. */
  preview: Schema.String,
  at: IsoDateTime,
});
export type SourceEvent = typeof SourceEvent.Type;

/** The last 24 hours of a source: replies drafted, tasks started, and messages dropped. */
export const SourceCounts = Schema.Struct({
  drafted: Schema.Int,
  tasks: Schema.Int,
  dropped: Schema.Int,
});
export type SourceCounts = typeof SourceCounts.Type;

export const SourceEventsSnapshot = Schema.Struct({
  events: Schema.Array(SourceEvent),
  last24h: SourceCounts,
});
export type SourceEventsSnapshot = typeof SourceEventsSnapshot.Type;

export const SlackThreadContextInput = Schema.Struct({ itemId: ItemId });
export type SlackThreadContextInput = typeof SlackThreadContextInput.Type;

export const SlackThreadMessage = Schema.Struct({
  ts: Schema.String,
  author: Schema.String,
  at: IsoDateTime,
  /** Mentions are resolved to names. */
  text: Schema.String,
  files: Schema.Array(Schema.String),
  mine: Schema.Boolean,
});
export type SlackThreadMessage = typeof SlackThreadMessage.Type;

/** A Slack Item's conversation as Slack has it now: the parent, then its replies. */
export const SlackThreadContext = Schema.Struct({
  /** `#infra`, or null for a DM. */
  where: Schema.NullOr(Schema.String),
  permalink: Schema.NullOr(Schema.String),
  messages: Schema.Array(SlackThreadMessage),
});
export type SlackThreadContext = typeof SlackThreadContext.Type;

export class SlackError extends Schema.TaggedError<SlackError>()("SlackError", {
  reason: Schema.Literals(["invalid-token", "not-connected", "failed"]),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}
