import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { HttpClient } from "effect/http";

import { SlackRawMessage } from "./normalize.ts";
import { callSlack, ConnectionUrl } from "./webApi.ts";

export type SlackSocketState = "connecting" | "connected" | "disconnected";

export interface SlackSocketEvent {
  readonly eventId: string | null;
  /** Above zero when Slack re-delivers an event it thinks went unacknowledged. */
  readonly retryAttempt: number;
  readonly event: SlackRawMessage;
}

export type SlackSocketSignal =
  | { readonly _tag: "event"; readonly event: SlackSocketEvent }
  /** `detail` explains a disconnect, such as Slack's error code. */
  | { readonly _tag: "state"; readonly state: SlackSocketState; readonly detail: string | null };

export type SlackSocketHandler = (signal: SlackSocketSignal) => Effect.Effect<void>;

export const socketState = (
  state: SlackSocketState,
  detail: string | null = null,
): SlackSocketSignal => ({ _tag: "state", state, detail });

const Frame = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.optional(Schema.String),
    envelope_id: Schema.optional(Schema.String),
    retry_attempt: Schema.optional(Schema.Number),
    payload: Schema.optional(
      Schema.Struct({
        event_id: Schema.optional(Schema.String),
        event: Schema.optional(SlackRawMessage),
      }),
    ),
  }),
);
const decodeFrame = Schema.decodeUnknownOption(Frame);
const encodeAck = Schema.encodeSync(
  Schema.fromJsonString(Schema.Struct({ envelope_id: Schema.String })),
);

const MIN_BACKOFF = Duration.seconds(1);
const MAX_BACKOFF_MS = 60_000;

type Incoming = "hello" | SlackSocketEvent;

/** One Socket Mode connection, from `apps.connections.open` until the socket closes. */
const connectOnce = Effect.fn("SlackSocketMode.connect")(
  function* (appToken: string, handle: SlackSocketHandler, onHello: Effect.Effect<void>) {
    const { url } = yield* callSlack("apps.connections.open", appToken, {}, ConnectionUrl);
    yield* Stream.callback<Incoming>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const socket = new WebSocket(url);
          socket.addEventListener("message", (message) => {
            const frame = decodeFrame(message.data);
            if (Option.isNone(frame)) return;
            const { envelope_id, type, payload, retry_attempt } = frame.value;
            // Acked before anything else runs: Slack re-delivers after 3 s.
            if (envelope_id !== undefined) socket.send(encodeAck({ envelope_id }));
            if (type === "hello") Queue.offerUnsafe(queue, "hello");
            // Slack wants a fresh connection; closing this one reconnects.
            if (type === "disconnect") socket.close();
            if (type === "events_api" && payload?.event !== undefined) {
              Queue.offerUnsafe(queue, {
                eventId: payload.event_id ?? null,
                retryAttempt: retry_attempt ?? 0,
                event: payload.event,
              });
            }
          });
          socket.addEventListener("close", () => Queue.endUnsafe(queue));
          socket.addEventListener("error", () => socket.close());
          return socket;
        }),
        (socket) => Effect.sync(() => socket.close()),
      ),
    ).pipe(
      Stream.runForEach((incoming) => {
        if (incoming === "hello")
          return onHello.pipe(Effect.andThen(handle(socketState("connected"))));
        return handle({ _tag: "event", event: incoming });
      }),
    );
    return "socket_closed";
  },
  Effect.catchTags({ SlackApiError: (error) => Effect.succeed(error.code) }),
);

/**
 * Socket Mode until interrupted: reconnects after every close with jittered exponential backoff,
 * which resets once Slack says hello.
 */
export const runSocketMode: (
  appToken: string,
  handle: SlackSocketHandler,
) => Effect.Effect<never, never, HttpClient.HttpClient> = Effect.fn("SlackSocketMode.run")(
  function* (appToken: string, handle: SlackSocketHandler) {
    let backoffMs = Duration.toMillis(MIN_BACKOFF);
    const resetBackoff = Effect.sync(() => {
      backoffMs = Duration.toMillis(MIN_BACKOFF);
    });
    while (true) {
      yield* handle(socketState("connecting"));
      const detail = yield* connectOnce(appToken, handle, resetBackoff);
      yield* handle(socketState("disconnected", detail));
      const jitter = yield* Random.next;
      yield* Effect.sleep(Duration.millis(backoffMs / 2 + (jitter * backoffMs) / 2));
      backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS);
    }
  },
  (effect, _appToken, handle) =>
    effect.pipe(Effect.ensuring(Effect.suspend(() => handle(socketState("disconnected"))))),
);
