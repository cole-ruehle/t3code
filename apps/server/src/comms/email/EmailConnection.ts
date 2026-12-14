import {
  createGmailProvider,
  createStubEmailProvider,
  type EmailApiError,
  exchangeGoogleCode,
  googleAuthorizationUrl,
  refreshGoogleToken,
  type EmailProvider,
  type GoogleClient,
  type StubEmailProvider,
} from "@t3tools/comm-email";
import {
  EmailError,
  type EmailAuthorization,
  type EmailAuthorizeInput,
  type EmailConnectInput,
  type EmailConnectionStatus,
  type SourceEventsSnapshot,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as FiberHandle from "effect/FiberHandle";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HttpClient } from "effect/http";

import * as ServerSecretStore from "../../auth/ServerSecretStore.ts";
import * as HostPowerMonitor from "../../background/HostPowerMonitor.ts";
import * as SourceEventLog from "../SourceEventLog.ts";
import * as EmailIntake from "./EmailIntake.ts";

interface Session extends EmailIntake.EmailSession {
  readonly sample: Effect.Effect<void> | null;
}

/** My mailbox's OAuth grant, the poll loop, and the connection's status and events. */
export class EmailConnection extends Context.Service<
  EmailConnection,
  {
    /** The current status, then each change. */
    readonly status: Stream.Stream<EmailConnectionStatus>;
    readonly events: Stream.Stream<SourceEventsSnapshot, EmailError>;
    /** The mailbox connected now, if any. */
    readonly session: Effect.Effect<EmailIntake.EmailSession | null>;
    /** Google's consent page for my OAuth client; `connect` takes the address it lands on. */
    readonly authorize: (
      input: EmailAuthorizeInput,
    ) => Effect.Effect<EmailAuthorization, EmailError>;
    /** Trades the pasted address for a grant (or picks the sample inbox) and starts polling. */
    readonly connect: (
      input: EmailConnectInput,
    ) => Effect.Effect<EmailConnectionStatus, EmailError>;
    /** Stops polling and removes the grant. */
    readonly disconnect: Effect.Effect<void, EmailError>;
    /** Adds one more email to the sample inbox and polls; fails for a real mailbox. */
    readonly sampleEvent: Effect.Effect<void, EmailError>;
  }
>()("t3/comms/email/EmailConnection") {}

const SECRET_NAME = "email-connection";
const POLL_INTERVAL = Duration.seconds(60);
const PENDING_TTL_MS = 10 * 60_000;
const REFRESH_MARGIN_MS = 60_000;

const StoredConnection = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      mode: Schema.Literal("gmail"),
      address: Schema.String,
      clientId: Schema.String,
      clientSecret: Schema.String,
      refreshToken: Schema.String,
    }),
    Schema.Struct({ mode: Schema.Literal("stub"), address: Schema.String }),
  ]),
);
type StoredConnection = typeof StoredConnection.Type;
const decodeStored = Schema.decodeUnknownOption(StoredConnection);
const encodeStored = Schema.encodeEffect(StoredConnection);

interface PendingAuthorization {
  readonly client: GoogleClient;
  readonly state: string;
  readonly verifier: string;
  readonly redirectUri: string;
  readonly startedAt: number;
}

const failed = (detail: string) => (cause: unknown) =>
  new EmailError({ reason: "failed", detail, cause });
const invalidClient = (detail: string) => new EmailError({ reason: "invalid-client", detail });

const disconnectedStatus: EmailConnectionStatus = { account: null, lastPollAt: null, detail: null };

const make = Effect.gen(function* () {
  const secrets = yield* ServerSecretStore.ServerSecretStore;
  const intake = yield* EmailIntake.EmailIntake;
  const log = yield* SourceEventLog.SourceEventLog;
  const hostPower = yield* HostPowerMonitor.HostPowerMonitor;
  const http = yield* HttpClient.HttpClient;
  const random = yield* SecureRandom.SecureRandom;
  const digest = yield* Digest.Digest;
  const lifecycle = yield* Semaphore.make(1);
  const pollFiber = yield* FiberHandle.make<void>();
  const session = yield* Ref.make<Session | null>(null);
  const status = yield* SubscriptionRef.make<EmailConnectionStatus>(disconnectedStatus);
  let pending: PendingAuthorization | null = null;

  const patchStatus = (patch: Partial<EmailConnectionStatus>) =>
    SubscriptionRef.update(status, (current) => ({ ...current, ...patch }));

  /** Access tokens last an hour; each call takes the cached one until it nearly expires. */
  const tokenSource = Effect.fn("EmailConnection.tokenSource")(function* (
    client: GoogleClient,
    refreshToken: string,
    initial: { readonly accessToken: string; readonly expiresAt: number } | null,
  ) {
    const cached = yield* Ref.make(initial);
    const refreshing = yield* Semaphore.make(1);
    return Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const current = yield* Ref.get(cached);
      if (current !== null && current.expiresAt - now > REFRESH_MARGIN_MS)
        return current.accessToken;
      const fresh = yield* refreshGoogleToken(client, refreshToken).pipe(
        Effect.provideService(HttpClient.HttpClient, http),
      );
      yield* Ref.set(cached, {
        accessToken: fresh.accessToken,
        expiresAt: now + fresh.expiresInSeconds * 1000,
      });
      return fresh.accessToken;
    }).pipe(refreshing.withPermits(1));
  });

  const gmailProvider = (accessToken: Effect.Effect<string, EmailApiError>) =>
    createGmailProvider(accessToken).pipe(
      Effect.map((provider): EmailProvider => provider),
      Effect.provideService(HttpClient.HttpClient, http),
    );

  const providerFor = Effect.fn("EmailConnection.providerFor")(function* (
    stored: StoredConnection,
  ) {
    if (stored.mode === "stub") return yield* createStubEmailProvider();
    const client = { clientId: stored.clientId, clientSecret: stored.clientSecret };
    return yield* gmailProvider(yield* tokenSource(client, stored.refreshToken, null));
  });

  const runPoll = Effect.fn("EmailConnection.poll")(
    function* (current: Session) {
      yield* intake.poll(current);
      yield* patchStatus({ lastPollAt: DateTime.formatIso(yield* DateTime.now), detail: null });
    },
    Effect.catch((error) =>
      Effect.logWarning("email poll failed", error.detail).pipe(
        Effect.andThen(patchStatus({ detail: error.detail })),
      ),
    ),
  );

  const start = Effect.fn("EmailConnection.start")(function* (
    provider: EmailProvider | StubEmailProvider,
    address: string,
  ) {
    const current: Session = {
      provider,
      address,
      sample: "emitSample" in provider ? provider.emitSample : null,
    };
    yield* Ref.set(session, current);
    yield* SubscriptionRef.set(status, {
      account: { address, mode: provider.mode },
      lastPollAt: null,
      detail: null,
    });
    yield* FiberHandle.run(
      pollFiber,
      runPoll(current).pipe(Effect.repeat(Schedule.spaced(POLL_INTERVAL)), Effect.asVoid),
    );
  });

  const save = (stored: StoredConnection) =>
    encodeStored(stored).pipe(
      Effect.flatMap((json) => secrets.set(SECRET_NAME, new TextEncoder().encode(json))),
      Effect.mapError(failed("The connection could not be saved.")),
    );

  const authorize = Effect.fn("EmailConnection.authorize")(function* (input: EmailAuthorizeInput) {
    if (!input.clientId.endsWith(".apps.googleusercontent.com")) {
      return yield* invalidClient("A Google OAuth client ID ends in .apps.googleusercontent.com.");
    }
    const randomText = (bytes: number) =>
      random.randomBytes(bytes).pipe(Effect.map(Base64Url.encode), Effect.orDie);
    const verifier = yield* randomText(32);
    const state = yield* randomText(16);
    const challenge = Base64Url.encode(
      yield* digest.digest(Digest.sha256, new TextEncoder().encode(verifier)).pipe(Effect.orDie),
    );
    // Nothing listens here: the browser fails to load it and I paste the address back, which
    // also works when this server runs on another machine.
    const port = yield* random.intBetween(20_000, 60_000).pipe(Effect.orDie);
    const redirectUri = `http://127.0.0.1:${port}/callback`;
    const client = { clientId: input.clientId, clientSecret: input.clientSecret };
    pending = {
      client,
      state,
      verifier,
      redirectUri,
      startedAt: yield* Clock.currentTimeMillis,
    };
    return {
      authorizationUrl: googleAuthorizationUrl({ client, redirectUri, state, challenge }),
    };
  });

  const connectGmail = Effect.fn("EmailConnection.connectGmail")(function* (callbackUrl: string) {
    const attempt = pending;
    const now = yield* Clock.currentTimeMillis;
    if (attempt === null || now - attempt.startedAt > PENDING_TTL_MS) {
      return yield* invalidClient("Start the Google sign-in again.");
    }
    const trimmed = callbackUrl.trim();
    const callback = URL.canParse(trimmed) ? new URL(trimmed) : null;
    if (
      callback === null ||
      `${callback.origin}${callback.pathname}` !== attempt.redirectUri ||
      callback.searchParams.get("state") !== attempt.state
    ) {
      return yield* invalidClient(
        "That address isn't from this sign-in. Paste the whole address your browser went to after you approved.",
      );
    }
    const code = callback.searchParams.get("code");
    if (code === null) {
      return yield* invalidClient(
        callback.searchParams.get("error") === "access_denied"
          ? "The Google sign-in was declined."
          : "Google didn't finish the sign-in. Start again.",
      );
    }
    const granted = yield* exchangeGoogleCode(attempt.client, {
      code,
      redirectUri: attempt.redirectUri,
      verifier: attempt.verifier,
    }).pipe(
      Effect.provideService(HttpClient.HttpClient, http),
      Effect.mapError((error) =>
        error.code === "unauthorized"
          ? invalidClient("Google didn't accept the client ID and secret, or the code expired.")
          : EmailIntake.emailError(error),
      ),
    );
    if (granted.refreshToken === null) {
      return yield* invalidClient(
        "Google sent no refresh token. Remove T3 Code at myaccount.google.com/permissions and connect again.",
      );
    }
    const provider = yield* gmailProvider(
      yield* tokenSource(attempt.client, granted.refreshToken, {
        accessToken: granted.accessToken,
        expiresAt: now + granted.expiresInSeconds * 1000,
      }),
    );
    const { address } = yield* provider.profile.pipe(Effect.mapError(EmailIntake.emailError));
    pending = null;
    return {
      provider,
      stored: {
        mode: "gmail",
        address,
        ...attempt.client,
        refreshToken: granted.refreshToken,
      } satisfies StoredConnection,
    };
  });

  const connect = Effect.fn("EmailConnection.connect")(function* (input: EmailConnectInput) {
    const { provider, stored } =
      "mode" in input
        ? yield* createStubEmailProvider().pipe(
            Effect.flatMap((stub) =>
              stub.profile.pipe(
                Effect.map(({ address }) => ({
                  provider: stub,
                  stored: { mode: "stub", address } satisfies StoredConnection,
                })),
              ),
            ),
            Effect.mapError(EmailIntake.emailError),
          )
        : yield* connectGmail(input.callbackUrl);
    yield* FiberHandle.clear(pollFiber);
    yield* intake.resetCursor({ provider, address: stored.address });
    yield* save(stored);
    yield* start(provider, stored.address);
    return yield* SubscriptionRef.get(status);
  }, lifecycle.withPermits(1));

  const disconnect = Effect.gen(function* () {
    yield* FiberHandle.clear(pollFiber);
    yield* Ref.set(session, null);
    yield* secrets
      .remove(SECRET_NAME)
      .pipe(Effect.mapError(failed("The connection could not be removed.")));
    yield* SubscriptionRef.set(status, disconnectedStatus);
  }).pipe(lifecycle.withPermits(1), Effect.withSpan("EmailConnection.disconnect"));

  const stored = yield* secrets.get(SECRET_NAME).pipe(
    Effect.map(Option.flatMap((bytes) => decodeStored(new TextDecoder().decode(bytes)))),
    Effect.orElseSucceed(() => Option.none()),
  );
  if (Option.isSome(stored)) yield* start(yield* providerFor(stored.value), stored.value.address);

  let suspended = (yield* hostPower.snapshot).suspended;
  yield* hostPower.streamChanges.pipe(
    Stream.runForEach((snapshot) =>
      Effect.gen(function* () {
        const resumed = suspended && !snapshot.suspended;
        suspended = snapshot.suspended;
        const current = yield* Ref.get(session);
        if (resumed && current !== null) yield* runPoll(current);
      }),
    ),
    Effect.forkScoped,
  );

  return EmailConnection.of({
    status: SubscriptionRef.changes(status),
    events: log.recent("email").pipe(Stream.mapError(failed("The events log could not be read."))),
    session: Ref.get(session),
    authorize,
    connect,
    disconnect,
    sampleEvent: Effect.gen(function* () {
      const current = yield* Ref.get(session);
      if (current?.sample == null) {
        return yield* new EmailError({
          reason: "not-connected",
          detail: "Sample emails need the sample inbox connected.",
        });
      }
      yield* current.sample;
      yield* runPoll(current);
    }).pipe(Effect.withSpan("EmailConnection.sampleEvent")),
  });
});

export const layer = Layer.effect(EmailConnection, make).pipe(
  Layer.provideMerge(EmailIntake.layer),
  Layer.provideMerge(SourceEventLog.layer),
);
