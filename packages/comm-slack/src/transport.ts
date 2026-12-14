import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient } from "effect/http";

import { SlackRawMessage, type SlackChannelKind } from "./normalize.ts";
import { runSocketMode, type SlackSocketHandler } from "./socketMode.ts";
import { callSlack, ConnectionUrl, type SlackApiError, type SlackParams } from "./webApi.ts";

export interface SlackIdentity {
  readonly teamId: string;
  readonly team: string;
  readonly url: string;
  readonly userId: string;
  readonly user: string;
}

export interface SlackConversationRef {
  readonly id: string;
  readonly kind: SlackChannelKind;
}

type Api<A> = Effect.Effect<A, SlackApiError>;

/** Everything T3 Code asks of a workspace: the real Web API and Socket Mode, or the sample stub. */
export interface SlackTransport {
  readonly mode: "slack" | "stub";
  /** Vets the user token and says who and where I am. */
  readonly authTest: Api<SlackIdentity>;
  /** Vets the app token by opening (and dropping) a Socket Mode URL. */
  readonly checkAppToken: Api<void>;
  readonly userName: (userId: string) => Api<string | null>;
  readonly conversationName: (channel: string) => Api<string | null>;
  /** My DMs and group DMs. */
  readonly directConversations: Api<ReadonlyArray<SlackConversationRef>>;
  /** Messages after `oldest`, each with its channel filled in. */
  readonly history: (channel: string, oldest: string) => Api<ReadonlyArray<SlackRawMessage>>;
  readonly replies: (channel: string, threadTs: string) => Api<ReadonlyArray<SlackRawMessage>>;
  /** Messages mentioning me after `oldest`, each with its channel and kind filled in. */
  readonly searchMentions: (userId: string, oldest: string) => Api<ReadonlyArray<SlackRawMessage>>;
  /** Posts as me; in the thread when `threadTs` is set. */
  readonly sendMessage: (input: {
    readonly channel: string;
    readonly text: string;
    readonly threadTs: string | undefined;
  }) => Api<{ readonly ts: string }>;
  readonly deleteMessage: (channel: string, ts: string) => Api<void>;
  readonly permalink: (channel: string, ts: string) => Api<string>;
  /** Socket Mode until interrupted. */
  readonly runSocket: (handle: SlackSocketHandler) => Effect.Effect<never>;
}

export interface SlackTokens {
  readonly appToken: string;
  readonly userToken: string;
}

const HISTORY_LIMIT = 50;
const PAGE_LIMIT = 200;

const ConversationInfo = Schema.Struct({
  id: Schema.String,
  name: Schema.optional(Schema.String),
  is_im: Schema.optional(Schema.Boolean),
  is_mpim: Schema.optional(Schema.Boolean),
  is_private: Schema.optional(Schema.Boolean),
  is_group: Schema.optional(Schema.Boolean),
});

const AuthTest = Schema.Struct({
  team_id: Schema.String,
  team: Schema.String,
  url: Schema.String,
  user_id: Schema.String,
  user: Schema.String,
});
const UserInfo = Schema.Struct({
  user: Schema.Struct({
    name: Schema.optional(Schema.String),
    real_name: Schema.optional(Schema.String),
    profile: Schema.optional(Schema.Struct({ display_name: Schema.optional(Schema.String) })),
  }),
});
const ConversationInfoResult = Schema.Struct({ channel: ConversationInfo });
const ConversationsPage = Schema.Struct({
  channels: Schema.Array(ConversationInfo),
  response_metadata: Schema.optional(
    Schema.Struct({ next_cursor: Schema.optional(Schema.String) }),
  ),
});
const Messages = Schema.Struct({ messages: Schema.Array(SlackRawMessage) });
const Posted = Schema.Struct({ ts: Schema.String });
const Permalink = Schema.Struct({ permalink: Schema.String });
const Ok = Schema.Struct({});
const SearchResult = Schema.Struct({
  messages: Schema.Struct({
    matches: Schema.Array(
      Schema.Struct({
        ts: Schema.String,
        user: Schema.optional(Schema.String),
        text: Schema.optional(Schema.String),
        permalink: Schema.optional(Schema.String),
        channel: ConversationInfo,
      }),
    ),
  }),
});

const kindOf = (channel: typeof ConversationInfo.Type): SlackChannelKind => {
  if (channel.is_im === true) return "im";
  if (channel.is_mpim === true) return "mpim";
  if (channel.is_private === true || channel.is_group === true) return "group";
  return "channel";
};

const threadTsFromPermalink = (permalink: string | undefined) => {
  if (permalink === undefined || !URL.canParse(permalink)) return undefined;
  return new URL(permalink).searchParams.get("thread_ts") ?? undefined;
};

/** Search filters by day and `after:` excludes the day it names, so ask from the day before. */
const searchAfterDate = (oldest: string) =>
  DateTime.formatIsoDateUtc(DateTime.makeUnsafe((Number(oldest) - 86_400) * 1000));

export const createSlackTransport = Effect.fn("createSlackTransport")(function* (
  tokens: SlackTokens,
) {
  const client = yield* HttpClient.HttpClient;
  const withClient = <A, E>(effect: Effect.Effect<A, E, HttpClient.HttpClient>) =>
    Effect.provideService(effect, HttpClient.HttpClient, client);
  const call = <S extends Schema.Decoder<unknown>>(
    method: string,
    params: SlackParams,
    schema: S,
  ) => withClient(callSlack(method, tokens.userToken, params, schema));

  const directPage = (cursor: string | undefined) =>
    call(
      "users.conversations",
      { types: "im,mpim", exclude_archived: true, limit: PAGE_LIMIT, cursor },
      ConversationsPage,
    );

  const transport: SlackTransport = {
    mode: "slack",
    authTest: call("auth.test", {}, AuthTest).pipe(
      Effect.map((result) => ({
        teamId: result.team_id,
        team: result.team,
        url: result.url,
        userId: result.user_id,
        user: result.user,
      })),
    ),
    checkAppToken: withClient(
      callSlack("apps.connections.open", tokens.appToken, {}, ConnectionUrl),
    ).pipe(Effect.asVoid),
    userName: (user) =>
      call("users.info", { user }, UserInfo).pipe(
        Effect.map(
          ({ user: info }) => info.profile?.display_name || info.real_name || info.name || null,
        ),
      ),
    conversationName: (channel) =>
      call("conversations.info", { channel }, ConversationInfoResult).pipe(
        Effect.map((result) => result.channel.name ?? null),
      ),
    directConversations: Effect.gen(function* () {
      const found: SlackConversationRef[] = [];
      let cursor: string | undefined;
      do {
        const page = yield* directPage(cursor);
        found.push(...page.channels.map((channel) => ({ id: channel.id, kind: kindOf(channel) })));
        cursor = page.response_metadata?.next_cursor || undefined;
      } while (cursor !== undefined);
      return found;
    }),
    history: (channel, oldest) =>
      call("conversations.history", { channel, oldest, limit: HISTORY_LIMIT }, Messages).pipe(
        Effect.map((result) => result.messages.map((message) => ({ ...message, channel }))),
      ),
    replies: (channel, ts) =>
      call("conversations.replies", { channel, ts }, Messages).pipe(
        Effect.map((result) => result.messages.map((message) => ({ ...message, channel }))),
      ),
    searchMentions: (userId, oldest) =>
      call(
        "search.messages",
        {
          query: `<@${userId}> after:${searchAfterDate(oldest)}`,
          sort: "timestamp",
          sort_dir: "desc",
          count: 100,
        },
        SearchResult,
      ).pipe(
        Effect.map((result) =>
          result.messages.matches
            .filter((match) => Number(match.ts) > Number(oldest))
            .map((match): SlackRawMessage => ({
              type: "message",
              channel: match.channel.id,
              channel_type: kindOf(match.channel),
              ts: match.ts,
              user: match.user,
              text: match.text,
              thread_ts: threadTsFromPermalink(match.permalink),
            })),
        ),
      ),
    sendMessage: ({ channel, text, threadTs }) =>
      call("chat.postMessage", { channel, text, thread_ts: threadTs }, Posted),
    deleteMessage: (channel, ts) => call("chat.delete", { channel, ts }, Ok).pipe(Effect.asVoid),
    permalink: (channel, ts) =>
      call("chat.getPermalink", { channel, message_ts: ts }, Permalink).pipe(
        Effect.map((result) => result.permalink),
      ),
    runSocket: (handle) => withClient(runSocketMode(tokens.appToken, handle)),
  };
  return transport;
});
