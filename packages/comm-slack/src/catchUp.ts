import * as Effect from "effect/Effect";

import { normalize, type NormalizedSlackMessage } from "./normalize.ts";
import type { SlackConversationRef, SlackTransport } from "./transport.ts";

// A few conversations at a time stays inside Slack's per-method rate limits.
const CONCURRENCY = 3;

/**
 * What arrived while the socket was down: every DM, group DM and watched channel since `oldest`,
 * plus mentions anywhere. Oldest first; overlaps between sources are left to intake's dedupe.
 */
export const catchUpMessages = Effect.fn("catchUpMessages")(function* (
  transport: SlackTransport,
  options: {
    readonly me: string;
    readonly oldest: string;
    readonly watchChannels: ReadonlyArray<string>;
  },
) {
  const direct = yield* transport.directConversations;
  const conversations: ReadonlyArray<SlackConversationRef> = [
    ...direct,
    ...options.watchChannels
      .filter((id) => !direct.some((conversation) => conversation.id === id))
      .map((id): SlackConversationRef => ({ id, kind: id.startsWith("G") ? "group" : "channel" })),
  ];
  const histories = yield* Effect.forEach(
    conversations,
    (conversation) =>
      transport
        .history(conversation.id, options.oldest)
        .pipe(
          Effect.map((messages) =>
            messages.map((message) => ({ ...message, channel_type: conversation.kind })),
          ),
        ),
    { concurrency: CONCURRENCY },
  );
  const mentions = yield* transport.searchMentions(options.me, options.oldest);
  return [...histories.flat(), ...mentions]
    .map(normalize)
    .filter((message): message is NormalizedSlackMessage => message !== null)
    .toSorted((left, right) => Number(left.ts) - Number(right.ts));
});
