import { type ItemAction, type ItemStatus, ItemTransitionError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

/** Client actions plus the ones only producers (triage, run outcomes) take. */
export type ItemTransition = ItemAction["type"] | "start" | "drop" | "needs_you" | "resume";

const TRANSITIONS: Record<ItemTransition, Partial<Record<ItemStatus, ItemStatus>>> = {
  start: { triaging: "working" },
  drop: { triaging: "dropped" },
  needs_you: { working: "needs_you" },
  resume: { needs_you: "working" },
  complete: { working: "done", needs_you: "done" },
  reopen: { done: "working" },
  snooze: { needs_you: "snoozed" },
  unsnooze: { snoozed: "needs_you" },
  dismiss: { needs_you: "dismissed" },
  restore: { dismissed: "needs_you", dropped: "needs_you" },
};

export const nextItemStatus = (
  from: ItemStatus,
  action: ItemTransition,
): Effect.Effect<ItemStatus, ItemTransitionError> => {
  const to = TRANSITIONS[action][from];
  return to === undefined
    ? Effect.fail(new ItemTransitionError({ from, action }))
    : Effect.succeed(to);
};
