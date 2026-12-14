import type { HostPowerSnapshot, PresenceAwayReason, PresenceState } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as HostPowerMonitor from "../background/HostPowerMonitor.ts";
import * as Settings from "../serverSettings.ts";

export class PresenceService extends Context.Service<
  PresenceService,
  {
    readonly current: Effect.Effect<PresenceState>;
    /** The current state, then each change. */
    readonly changes: Stream.Stream<PresenceState>;
    /** A person used a client on this host. */
    readonly ping: Effect.Effect<void>;
    /** A manual override; the next lock clears it. */
    readonly set: (away: boolean) => Effect.Effect<void>;
  }
>()("t3/presence/PresenceService") {}

interface Inputs {
  readonly locked: boolean;
  readonly suspended: boolean;
  readonly lastInteractionMs: number;
  readonly manual: "away" | "here" | null;
  readonly idleMs: number;
}

const awayReason = (inputs: Inputs, nowMs: number): PresenceAwayReason | null => {
  if (inputs.manual === "away") return "manual";
  if (inputs.manual === "here") return null;
  if (inputs.suspended) return "suspended";
  if (inputs.locked) return "locked";
  return nowMs - inputs.lastInteractionMs >= inputs.idleMs ? "idle" : null;
};

const minutesToMs = (minutes: number) => minutes * 60_000;

const make = Effect.gen(function* () {
  const hostPower = yield* HostPowerMonitor.HostPowerMonitor;
  const settings = yield* Settings.ServerSettingsService;
  const startedMs = yield* Clock.currentTimeMillis;
  const idleMinutes = yield* settings.getSettings.pipe(
    Effect.map((value) => value.awayIdleMinutes),
    Effect.orElseSucceed(() => 10),
  );
  const host = yield* hostPower.snapshot;
  let inputs: Inputs = {
    locked: host.locked === "true",
    suspended: host.suspended,
    lastInteractionMs: startedMs,
    manual: null,
    idleMs: minutesToMs(idleMinutes),
  };
  const startedAt = DateTime.formatIso(DateTime.makeUnsafe(startedMs));
  const initialReason = awayReason(inputs, startedMs);
  const state = yield* SubscriptionRef.make<PresenceState>({
    away: initialReason !== null,
    reason: initialReason,
    since: startedAt,
    leftAt: null,
  });
  const idleTimer = yield* FiberHandle.make<void>();
  const lock = yield* Semaphore.make(1);
  const scope = yield* Effect.scope;

  const refresh: Effect.Effect<void> = Effect.gen(function* () {
    const nowMs = yield* Clock.currentTimeMillis;
    const reason = awayReason(inputs, nowMs);
    const current = yield* SubscriptionRef.get(state);
    const away = reason !== null;
    if (away !== current.away) {
      yield* SubscriptionRef.set(state, {
        away,
        reason,
        since: DateTime.formatIso(DateTime.makeUnsafe(nowMs)),
        leftAt: away ? current.leftAt : current.since,
      });
    } else if (reason !== current.reason) {
      yield* SubscriptionRef.set(state, { ...current, reason });
    }
    if (reason === null && inputs.manual === null) {
      const remaining = inputs.lastInteractionMs + inputs.idleMs - nowMs;
      yield* FiberHandle.run(
        idleTimer,
        // Forked out of the handle: the refresh replaces or clears the timer that started it.
        Effect.sleep(Math.max(remaining, 0)).pipe(
          Effect.andThen(Effect.forkIn(lock.withPermits(1)(refresh), scope)),
        ),
      );
    } else {
      yield* FiberHandle.clear(idleTimer);
    }
  });

  const update = (next: (current: Inputs, nowMs: number) => Inputs) =>
    lock.withPermits(1)(
      Clock.currentTimeMillis.pipe(
        Effect.flatMap((nowMs) => {
          inputs = next(inputs, nowMs);
          return refresh;
        }),
      ),
    );

  const onHostPower = (snapshot: HostPowerSnapshot) =>
    update((current, nowMs) => {
      const locked = snapshot.locked === "true";
      const wasAsleep = current.locked || current.suspended;
      const asleep = locked || snapshot.suspended;
      return {
        ...current,
        locked,
        suspended: snapshot.suspended,
        manual: asleep && !wasAsleep ? null : current.manual,
        // Unlocking is the person coming back.
        lastInteractionMs: wasAsleep && !asleep ? nowMs : current.lastInteractionMs,
      };
    });

  yield* hostPower.streamChanges.pipe(Stream.runForEach(onHostPower), Effect.forkScoped);
  yield* Stream.unwrap(settings.subscribeChanges).pipe(
    Stream.map((value) => value.awayIdleMinutes),
    Stream.changes,
    Stream.runForEach((minutes) =>
      update((current) => ({ ...current, idleMs: minutesToMs(minutes) })),
    ),
    Effect.forkScoped,
  );
  yield* lock.withPermits(1)(refresh);

  return PresenceService.of({
    current: SubscriptionRef.get(state),
    changes: SubscriptionRef.changes(state),
    ping: update((current, nowMs) => ({ ...current, lastInteractionMs: nowMs })).pipe(
      Effect.withSpan("PresenceService.ping"),
    ),
    set: Effect.fn("PresenceService.set")(function* (away: boolean) {
      yield* update((current, nowMs) => ({
        ...current,
        manual: away ? "away" : "here",
        lastInteractionMs: away ? current.lastInteractionMs : nowMs,
      }));
    }),
  });
});

export const layer = Layer.effect(PresenceService, make);
