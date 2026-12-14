import type { HostPowerSnapshot } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as HostPowerMonitor from "../background/HostPowerMonitor.ts";
import * as Settings from "../serverSettings.ts";
import * as PresenceService from "./PresenceService.ts";

const unlocked: HostPowerSnapshot = {
  source: "electron-main",
  idle: "false",
  idleSeconds: 0,
  locked: "false",
  suspended: false,
  onBattery: "false",
  lowPowerMode: "unknown",
  thermalState: "nominal",
  stale: false,
  updatedAt: DateTime.makeUnsafe(0),
};

it.effect("combines lock, idle time, pings and the manual override", () =>
  Effect.gen(function* () {
    const monitor = yield* HostPowerMonitor.HostPowerMonitor;
    const presence = yield* PresenceService.PresenceService;
    const state = () =>
      Effect.yieldNow.pipe(
        Effect.andThen(presence.current),
        Effect.map(({ away, reason }) => ({ away, reason })),
      );
    const report = (locked: boolean, at: number) =>
      monitor
        .report({
          ...unlocked,
          locked: locked ? "true" : "false",
          updatedAt: DateTime.makeUnsafe(at),
        })
        .pipe(Effect.andThen(Effect.yieldNow));

    expect(yield* state()).toEqual({ away: false, reason: null });

    yield* report(true, 1);
    expect(yield* state()).toEqual({ away: true, reason: "locked" });
    const left = yield* presence.current;

    yield* TestClock.adjust(Duration.minutes(30));
    yield* report(false, 2);
    const back = yield* presence.current;
    expect(back).toMatchObject({ away: false, reason: null, leftAt: left.since });

    yield* TestClock.adjust(Duration.minutes(9));
    yield* presence.ping;
    yield* TestClock.adjust(Duration.minutes(9));
    expect(yield* state()).toEqual({ away: false, reason: null });
    yield* TestClock.adjust(Duration.minutes(1));
    expect(yield* state()).toEqual({ away: true, reason: "idle" });

    yield* presence.set(false);
    yield* TestClock.adjust(Duration.hours(1));
    expect(yield* state()).toEqual({ away: false, reason: null });

    yield* report(true, 3);
    expect(yield* state()).toEqual({ away: true, reason: "locked" });

    yield* presence.set(true);
    yield* report(false, 4);
    expect(yield* state()).toEqual({ away: true, reason: "manual" });
  }).pipe(
    Effect.provide(
      PresenceService.layer.pipe(
        Layer.provideMerge(
          Layer.effect(HostPowerMonitor.HostPowerMonitor, HostPowerMonitor.make(unlocked)),
        ),
        Layer.provide(Settings.layerTest()),
      ),
    ),
  ),
);
