import {
  createSlackTransport,
  createStubTransport,
  isStubTokens,
  normalize,
  slackManifestLinks,
  STUB_TOKENS,
  type SlackIdentity,
  type SlackSocketSignal,
  type SlackTokens,
  type SlackTransport,
  type StubSlackTransport,
} from "@t3tools/comm-slack";
import {
  SlackError,
  type SlackConnectInput,
  type SlackConnectionStatus,
  type SlackManifest,
  type SourceEventsSnapshot,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient } from "effect/http";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as HostPowerMonitor from "../../background/HostPowerMonitor.ts";
import * as SourceEventLog from "../SourceEventLog.ts";
import * as SlackIntake from "./SlackIntake.ts";

/** My Slack app's tokens and who they belong to; status, events and the socket's lifecycle. */
export class SlackConnection extends Context.Service<
  SlackConnection,
  {
    /** The current status, then each change. */
    readonly status: Stream.Stream<SlackConnectionStatus>;
    readonly manifest: Effect.Effect<SlackManifest>;
    readonly events: Stream.Stream<SourceEventsSnapshot, SlackError>;
    /** The workspace connected now, if any. */
    readonly session: Effect.Effect<SlackIntake.SlackSession | null>;
    /** Vets both tokens with Slack, stores them, and opens the socket. */
    readonly connect: (
      input: SlackConnectInput,
    ) => Effect.Effect<SlackConnectionStatus, SlackError>;
    /** Closes the socket and removes the tokens. */
    readonly disconnect: Effect.Effect<void, SlackError>;
    readonly setWatch: (channels: ReadonlyArray<string>) => Effect.Effect<void, SlackError>;
    /** Sends one more message from the sample workspace; fails for a real one. */
    readonly sampleEvent: Effect.Effect<void, SlackError>;
  }
>()("t3/comms/slack/SlackConnection") {}

const SECRET_NAME = "slack-connection";

const StoredConnection = Schema.fromJsonString(
  Schema.Struct({
    appToken: Schema.String,
    userToken: Schema.String,
    identity: Schema.Struct({
      teamId: Schema.String,
      team: Schema.String,
      url: Schema.String,
      userId: Schema.String,
      user: Schema.String,
    }),
  }),
);
const decodeStored = Schema.decodeUnknownOption(StoredConnection);
const encodeStored = Schema.encodeEffect(StoredConnection);

interface Session extends SlackIntake.SlackSession {
  readonly sample: Effect.Effect<void> | null;
}

const invalidToken = (detail: string) => new SlackError({ reason: "invalid-token", detail });
const failed = (detail: string) => (cause: unknown) =>
  new SlackError({ reason: "failed", detail, cause });

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const intake = yield* SlackIntake.SlackIntake;
  const log = yield* SourceEventLog.SourceEventLog;
  const hostPower = yield* HostPowerMonitor.HostPowerMonitor;
  const lifecycle = yield* Semaphore.make(1);
  const socketFiber = yield* FiberHandle.make<void>();
  const session = yield* Ref.make<Session | null>(null);
  const channelNames = new Map<string, string | null>();
  const http = yield* HttpClient.HttpClient;

  const transportFor = (tokens: SlackTokens) =>
    isStubTokens(tokens)
      ? createStubTransport()
      : createSlackTransport(tokens).pipe(
          Effect.map((transport): SlackTransport => transport),
          Effect.provideService(HttpClient.HttpClient, http),
        );

  const disconnectedStatus = (watchChannels: SlackConnectionStatus["watchChannels"]) =>
    ({
      mode: null,
      workspace: null,
      me: null,
      socket: "disconnected",
      lastCatchUpAt: null,
      detail: null,
      watchChannels,
    }) satisfies SlackConnectionStatus;

  const watchedWithNames = Effect.gen(function* () {
    const current = yield* Ref.get(session);
    const ids = yield* intake.watchChannels;
    return yield* Effect.forEach(ids, (id) => {
      if (current === null || channelNames.has(id)) {
        return Effect.succeed({ id, name: channelNames.get(id) ?? null });
      }
      return current.transport.conversationName(id).pipe(
        Effect.orElseSucceed(() => null),
        Effect.tap((name) => Effect.sync(() => channelNames.set(id, name))),
        Effect.map((name) => ({ id, name })),
      );
    });
  });

  const status = yield* SubscriptionRef.make<SlackConnectionStatus>(
    disconnectedStatus(yield* watchedWithNames),
  );
  const patchStatus = (patch: Partial<SlackConnectionStatus>) =>
    SubscriptionRef.update(status, (current) => ({ ...current, ...patch }));

  const runCatchUp = Effect.fn("SlackConnection.catchUp")(
    function* (current: Session) {
      yield* intake.catchUp(current);
      yield* patchStatus({ lastCatchUpAt: DateTime.formatIso(yield* DateTime.now) });
    },
    Effect.catch((error) =>
      Effect.logWarning("slack catch-up failed", error.detail).pipe(
        Effect.andThen(patchStatus({ detail: error.detail })),
      ),
    ),
  );

  const onSignal = (current: Session) => (signal: SlackSocketSignal) => {
    if (signal._tag === "event") {
      const message = normalize(signal.event.event);
      return message === null
        ? Effect.void
        : intake.ingest(current, message, {
            via: "socket",
            retryAttempt: signal.event.retryAttempt,
          });
    }
    const { state, detail } = signal;
    return patchStatus({
      socket: state,
      ...(state === "connected" ? { detail: null } : {}),
      ...(detail === null ? {} : { detail }),
    }).pipe(
      // Every (re)connect closes the gap the socket left.
      Effect.andThen(state === "connected" ? Effect.forkChild(runCatchUp(current)) : Effect.void),
      Effect.asVoid,
    );
  };

  const start = Effect.fn("SlackConnection.start")(function* (
    transport: SlackTransport | StubSlackTransport,
    identity: SlackIdentity,
  ) {
    const current: Session = {
      transport,
      identity,
      sample: "emitSample" in transport ? transport.emitSample : null,
    };
    channelNames.clear();
    yield* Ref.set(session, current);
    yield* FiberHandle.clear(socketFiber);
    yield* SubscriptionRef.set(status, {
      mode: transport.mode,
      workspace: { id: identity.teamId, name: identity.team, url: identity.url },
      me: { id: identity.userId, name: identity.user },
      socket: "connecting",
      lastCatchUpAt: null,
      detail: null,
      watchChannels: yield* watchedWithNames,
    });
    yield* FiberHandle.run(socketFiber, transport.runSocket(onSignal(current)));
  });

  const connect = Effect.fn("SlackConnection.connect")(function* (input: SlackConnectInput) {
    const tokens =
      input.mode === "stub"
        ? STUB_TOKENS
        : { appToken: input.appToken.trim(), userToken: input.userToken.trim() };
    if (!isStubTokens(tokens)) {
      if (!tokens.appToken.startsWith("xapp-"))
        return yield* invalidToken("The app-level token starts with xapp-.");
      if (!tokens.userToken.startsWith("xoxp-"))
        return yield* invalidToken("The user token starts with xoxp-.");
    }
    const transport = yield* transportFor(tokens);
    const identity = yield* transport.authTest.pipe(Effect.mapError(SlackIntake.slackError));
    yield* transport.checkAppToken.pipe(Effect.mapError(SlackIntake.slackError));
    const stored = yield* encodeStored({ ...tokens, identity }).pipe(
      Effect.mapError(failed("The tokens could not be saved.")),
    );
    yield* secrets
      .set(SECRET_NAME, new TextEncoder().encode(stored))
      .pipe(Effect.mapError(failed("The tokens could not be saved.")));
    yield* start(transport, identity);
    return yield* SubscriptionRef.get(status);
  }, lifecycle.withPermits(1));

  const disconnect = Effect.gen(function* () {
    yield* FiberHandle.clear(socketFiber);
    yield* Ref.set(session, null);
    yield* secrets
      .remove(SECRET_NAME)
      .pipe(Effect.mapError(failed("The tokens could not be removed.")));
    yield* SubscriptionRef.set(status, disconnectedStatus(yield* watchedWithNames));
  }).pipe(lifecycle.withPermits(1), Effect.withSpan("SlackConnection.disconnect"));

  // Reconnects from the stored identity without a round trip; the socket retries while offline.
  const stored = yield* secrets.get(SECRET_NAME).pipe(
    Effect.map(Option.flatMap((bytes) => decodeStored(new TextDecoder().decode(bytes)))),
    Effect.orElseSucceed(() => Option.none()),
  );
  if (Option.isSome(stored)) {
    const { identity, ...tokens } = stored.value;
    yield* start(yield* transportFor(tokens), identity);
  }

  let suspended = (yield* hostPower.snapshot).suspended;
  yield* hostPower.streamChanges.pipe(
    Stream.runForEach((snapshot) =>
      Effect.gen(function* () {
        const resumed = suspended && !snapshot.suspended;
        suspended = snapshot.suspended;
        const current = yield* Ref.get(session);
        if (resumed && current !== null) yield* runCatchUp(current);
      }),
    ),
    Effect.forkScoped,
  );

  return SlackConnection.of({
    status: SubscriptionRef.changes(status),
    manifest: Effect.sync(() => slackManifestLinks()),
    events: log.recent("slack").pipe(Stream.mapError(failed("The events log could not be read."))),
    session: Ref.get(session),
    connect,
    disconnect,
    setWatch: Effect.fn("SlackConnection.setWatch")(function* (channels: ReadonlyArray<string>) {
      yield* intake.setWatchChannels(channels);
      yield* patchStatus({ watchChannels: yield* watchedWithNames });
    }),
    sampleEvent: Effect.gen(function* () {
      const current = yield* Ref.get(session);
      if (current?.sample == null) {
        return yield* new SlackError({
          reason: "not-connected",
          detail: "Sample messages need the sample workspace connected.",
        });
      }
      yield* current.sample;
    }).pipe(Effect.withSpan("SlackConnection.sampleEvent")),
  });
});

export const layer = Layer.effect(SlackConnection, make).pipe(
  Layer.provideMerge(SlackIntake.layer),
  Layer.provideMerge(SourceEventLog.layer),
);
