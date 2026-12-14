import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

export class SlackApiError extends Schema.TaggedError<SlackApiError>()("SlackApiError", {
  method: Schema.String,
  /** Slack's `error` code, such as `invalid_auth`, or one of ours: `http_<status>`, `network_error`. */
  code: Schema.String,
}) {
  override get message(): string {
    return `Slack ${this.method}: ${this.code}`;
  }
}

const Envelope = Schema.Struct({ ok: Schema.Boolean, error: Schema.optional(Schema.String) });
const decodeEnvelope = Schema.decodeUnknownEffect(Envelope);

export const ConnectionUrl = Schema.Struct({ url: Schema.String });

const REQUEST_TIMEOUT = Duration.seconds(20);
const MAX_RATE_LIMIT_WAIT_SECONDS = 30;

export type SlackParams = Record<string, string | number | boolean | undefined>;

/** Calls one Web API method and decodes the fields `schema` names; waits out one 429. */
export const callSlack = Effect.fn("callSlack")(function* <S extends Schema.Decoder<unknown>>(
  method: string,
  token: string,
  params: SlackParams,
  schema: S,
) {
  const client = yield* HttpClient.HttpClient;
  const body: Record<string, string> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) body[key] = String(value);
  }
  const fail = (code: string) => Effect.fail(new SlackApiError({ method, code }));
  const send = client
    .execute(
      HttpClientRequest.post(`https://slack.com/api/${method}`).pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.bodyUrlParams(body),
      ),
    )
    .pipe(
      Effect.timeout(REQUEST_TIMEOUT),
      Effect.catch(() => fail("network_error")),
    );

  let response = yield* send;
  if (response.status === 429) {
    const retryAfter = Number(response.headers["retry-after"] ?? "1");
    const seconds = Number.isFinite(retryAfter) ? retryAfter : 1;
    yield* Effect.sleep(Duration.seconds(Math.min(seconds, MAX_RATE_LIMIT_WAIT_SECONDS)));
    response = yield* send;
  }
  if (response.status >= 400) return yield* fail(`http_${response.status}`);
  const json = yield* response.json.pipe(Effect.catch(() => fail("invalid_response")));
  const envelope = yield* decodeEnvelope(json).pipe(Effect.catch(() => fail("invalid_response")));
  if (!envelope.ok) return yield* fail(envelope.error ?? "unknown_error");
  return yield* Schema.decodeEffect(schema)(json).pipe(
    Effect.catch(() => fail("invalid_response")),
  );
});
