import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

import {
  EmailApiError,
  type EmailChange,
  type EmailMessage,
  type EmailProvider,
} from "./EmailProvider.ts";
import {
  attachmentsOf,
  calendarOf,
  encodeBase64Url,
  headersOf,
  type MimePart,
  parseAddress,
  parseAddressList,
  textOf,
} from "./mime.ts";

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";
const REQUEST_TIMEOUT = Duration.seconds(20);

/** My own Google Cloud OAuth client (Desktop app type), which the user enters. */
export interface GoogleClient {
  readonly clientId: string;
  readonly clientSecret: string;
}

/** Google's consent page; it redirects to a loopback address the user pastes back. */
export const googleAuthorizationUrl = (input: {
  readonly client: GoogleClient;
  readonly redirectUri: string;
  readonly state: string;
  readonly challenge: string;
}) => {
  const url = new URL(AUTHORIZE_URL);
  url.searchParams.set("client_id", input.client.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GMAIL_SCOPE);
  url.searchParams.set("state", input.state);
  url.searchParams.set("code_challenge", input.challenge);
  url.searchParams.set("code_challenge_method", "S256");
  // Google issues a refresh token only when asked for offline access.
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent");
  return url.toString();
};

const Token = Schema.Struct({
  access_token: Schema.String,
  expires_in: Schema.Number,
  refresh_token: Schema.optional(Schema.String),
});
const TokenError = Schema.Struct({ error: Schema.optional(Schema.String) });
const decodeToken = Schema.decodeUnknownEffect(Token);
const decodeTokenError = Schema.decodeUnknownOption(TokenError);

const tokenRequest = Effect.fn("googleTokenRequest")(function* (
  operation: string,
  params: Record<string, string>,
) {
  const client = yield* HttpClient.HttpClient;
  const fail = (code: string) => Effect.fail(new EmailApiError({ operation, code }));
  const response = yield* client
    .execute(
      HttpClientRequest.post(TOKEN_URL).pipe(
        HttpClientRequest.acceptJson,
        HttpClientRequest.bodyUrlParams(params),
      ),
    )
    .pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.catch(() => fail("network_error")),
    );
  const json = yield* response.json.pipe(Effect.catch(() => fail("invalid_response")));
  if (response.status >= 400) {
    const error = decodeTokenError(json);
    const code = error._tag === "Some" ? error.value.error : undefined;
    // A revoked or expired grant (a client left in Testing expires them after 7 days).
    return yield* fail(
      code === "invalid_grant" || code === "invalid_client"
        ? "unauthorized"
        : `http_${response.status}`,
    );
  }
  const token = yield* decodeToken(json).pipe(Effect.catch(() => fail("invalid_response")));
  return {
    accessToken: token.access_token,
    expiresInSeconds: token.expires_in,
    refreshToken: token.refresh_token ?? null,
  };
});

export const exchangeGoogleCode = (
  client: GoogleClient,
  input: { readonly code: string; readonly redirectUri: string; readonly verifier: string },
) =>
  tokenRequest("token", {
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.verifier,
    client_id: client.clientId,
    client_secret: client.clientSecret,
  });

export const refreshGoogleToken = (client: GoogleClient, refreshToken: string) =>
  tokenRequest("refresh", {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: client.clientId,
    client_secret: client.clientSecret,
  });

const Part: Schema.Codec<MimePart> = Schema.Struct({
  mimeType: Schema.optional(Schema.String),
  filename: Schema.optional(Schema.String),
  headers: Schema.optional(
    Schema.Array(Schema.Struct({ name: Schema.String, value: Schema.String })),
  ),
  body: Schema.optional(Schema.Struct({ data: Schema.optional(Schema.String) })),
  parts: Schema.optional(Schema.Array(Schema.suspend((): Schema.Codec<MimePart> => Part))),
});
const GmailMessage = Schema.Struct({
  id: Schema.String,
  threadId: Schema.String,
  labelIds: Schema.optional(Schema.Array(Schema.String)),
  internalDate: Schema.optional(Schema.String),
  payload: Part,
});
const GmailThread = Schema.Struct({ id: Schema.String, messages: Schema.Array(GmailMessage) });
const Profile = Schema.Struct({ emailAddress: Schema.String, historyId: Schema.String });
const MessageRef = Schema.Struct({ id: Schema.String, threadId: Schema.String });
const History = Schema.Struct({
  history: Schema.optional(
    Schema.Array(
      Schema.Struct({
        messagesAdded: Schema.optional(
          Schema.Array(
            Schema.Struct({
              message: Schema.Struct({
                ...MessageRef.fields,
                labelIds: Schema.optional(Schema.Array(Schema.String)),
              }),
            }),
          ),
        ),
      }),
    ),
  ),
  historyId: Schema.String,
  nextPageToken: Schema.optional(Schema.String),
});
const Draft = Schema.Struct({ id: Schema.String });
const Ignored = Schema.Unknown;

export const toEmailMessage = (raw: typeof GmailMessage.Type): EmailMessage => {
  const headers = headersOf(raw.payload);
  return {
    id: raw.id,
    threadId: raw.threadId,
    messageId: headers["message-id"] ?? null,
    references: headers["references"] ?? null,
    from: parseAddress(headers["from"] ?? ""),
    replyTo: parseAddressList(headers["reply-to"]),
    to: parseAddressList(headers["to"]),
    cc: parseAddressList(headers["cc"]),
    subject: headers["subject"] ?? "",
    at: DateTime.formatIso(DateTime.makeUnsafe(Number(raw.internalDate ?? "0"))),
    labels: raw.labelIds ?? [],
    headers,
    text: textOf(raw.payload),
    attachments: attachmentsOf(raw.payload),
    calendar: calendarOf(raw.payload),
  };
};

/** The Gmail REST API as an `EmailProvider`; `accessToken` hands out a fresh token per call. */
export const createGmailProvider = Effect.fn("createGmailProvider")(function* (
  accessToken: Effect.Effect<string, EmailApiError>,
) {
  const client = yield* HttpClient.HttpClient;

  const call = Effect.fn("gmailCall")(function* <S extends Schema.Decoder<unknown>>(
    operation: string,
    request: HttpClientRequest.HttpClientRequest,
    schema: S,
  ) {
    const fail = (code: string) => Effect.fail(new EmailApiError({ operation, code }));
    const token = yield* accessToken;
    const response = yield* client
      .execute(request.pipe(HttpClientRequest.bearerToken(token), HttpClientRequest.acceptJson))
      .pipe(
        Effect.timeout(REQUEST_TIMEOUT),
        Effect.catch(() => fail("network_error")),
      );
    if (response.status === 401 || response.status === 403) return yield* fail("unauthorized");
    if (response.status === 404) return yield* fail("not_found");
    if (response.status >= 400) return yield* fail(`http_${response.status}`);
    const json = yield* response.json.pipe(Effect.catch(() => fail("invalid_response")));
    return yield* Schema.decodeEffect(schema)(json).pipe(
      Effect.catch(() => fail("invalid_response")),
    );
  });

  const draftBody = (threadId: string, raw: string) => ({
    message: { threadId, raw: encodeBase64Url(raw) },
  });

  const provider: EmailProvider = {
    mode: "gmail",
    profile: call("profile", HttpClientRequest.get(`${API}/profile`), Profile).pipe(
      Effect.map((profile) => ({ address: profile.emailAddress, cursor: profile.historyId })),
    ),
    listChanges: Effect.fn("gmail.listChanges")(function* (cursor: string) {
      const changes: Array<EmailChange> = [];
      let pageToken: string | undefined;
      let next = cursor;
      do {
        const page = yield* call(
          "history",
          HttpClientRequest.get(`${API}/history`).pipe(
            HttpClientRequest.setUrlParams({
              startHistoryId: cursor,
              historyTypes: "messageAdded",
              ...(pageToken === undefined ? {} : { pageToken }),
            }),
          ),
          History,
        ).pipe(
          Effect.mapError((error) =>
            error.code === "not_found"
              ? new EmailApiError({ operation: "history", code: "cursor_expired" })
              : error,
          ),
        );
        for (const entry of page.history ?? []) {
          for (const { message } of entry.messagesAdded ?? []) {
            changes.push({
              id: message.id,
              threadId: message.threadId,
              labels: message.labelIds ?? [],
            });
          }
        }
        next = page.historyId;
        pageToken = page.nextPageToken;
      } while (pageToken !== undefined);
      return { changes, cursor: next };
    }),
    getMessage: (id) =>
      call(
        "message",
        HttpClientRequest.get(`${API}/messages/${encodeURIComponent(id)}`).pipe(
          HttpClientRequest.setUrlParams({ format: "full" }),
        ),
        GmailMessage,
      ).pipe(Effect.map(toEmailMessage)),
    getThread: (threadId) =>
      call(
        "thread",
        HttpClientRequest.get(`${API}/threads/${encodeURIComponent(threadId)}`).pipe(
          HttpClientRequest.setUrlParams({ format: "full" }),
        ),
        GmailThread,
      ).pipe(
        Effect.map((thread) => ({ id: thread.id, messages: thread.messages.map(toEmailMessage) })),
      ),
    createDraft: (threadId, raw) =>
      call(
        "drafts.create",
        HttpClientRequest.post(`${API}/drafts`).pipe(
          HttpClientRequest.bodyJsonUnsafe(draftBody(threadId, raw)),
        ),
        Draft,
      ).pipe(Effect.map((draft) => ({ draftId: draft.id }))),
    updateDraft: (draftId, threadId, raw) =>
      call(
        "drafts.update",
        HttpClientRequest.put(`${API}/drafts/${encodeURIComponent(draftId)}`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ id: draftId, ...draftBody(threadId, raw) }),
        ),
        Ignored,
      ).pipe(Effect.asVoid),
    sendDraft: (draftId) =>
      call(
        "drafts.send",
        HttpClientRequest.post(`${API}/drafts/send`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ id: draftId }),
        ),
        MessageRef,
      ).pipe(Effect.map((message) => ({ messageId: message.id }))),
    replyToInvite: (threadId, raw) =>
      call(
        "messages.send",
        HttpClientRequest.post(`${API}/messages/send`).pipe(
          HttpClientRequest.bodyJsonUnsafe({ threadId, raw: encodeBase64Url(raw) }),
        ),
        MessageRef,
      ).pipe(Effect.map((message) => ({ messageId: message.id }))),
  };
  return provider;
});
