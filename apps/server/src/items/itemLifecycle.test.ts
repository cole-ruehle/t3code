import { ItemStatus } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { type ItemTransition, nextItemStatus } from "./itemLifecycle.ts";

// Every arrow in the Item lifecycle diagram; every other pair must be refused.
const ARROWS = [
  "triaging --drop--> dropped",
  "triaging --start--> working",
  "working --needs_you--> needs_you",
  "needs_you --needs_you--> needs_you",
  "needs_you --resume--> working",
  "needs_you --complete--> done",
  "working --complete--> done",
  "done --reopen--> working",
  "needs_you --snooze--> snoozed",
  "snoozed --unsnooze--> needs_you",
  "needs_you --dismiss--> dismissed",
  "dismissed --restore--> needs_you",
  "dropped --restore--> needs_you",
];

const TRANSITIONS: ReadonlyArray<ItemTransition> = [
  "start",
  "drop",
  "needs_you",
  "resume",
  "complete",
  "reopen",
  "snooze",
  "unsnooze",
  "dismiss",
  "restore",
];

it.effect("allows exactly the lifecycle's arrows", () =>
  Effect.gen(function* () {
    const allowed: Array<string> = [];
    for (const from of ItemStatus.literals) {
      for (const transition of TRANSITIONS) {
        const to = yield* nextItemStatus(from, transition).pipe(
          Effect.catchTags({ ItemTransitionError: () => Effect.succeed(null) }),
        );
        if (to !== null) allowed.push(`${from} --${transition}--> ${to}`);
      }
    }
    expect(allowed.toSorted()).toEqual(ARROWS.toSorted());
  }),
);
