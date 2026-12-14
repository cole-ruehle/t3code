import {
  ITEM_TRANSITIONS,
  type ItemStatus,
  type ItemTransition,
  ItemTransitionError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

export type { ItemTransition };

export const nextItemStatus = (
  from: ItemStatus,
  action: ItemTransition,
): Effect.Effect<ItemStatus, ItemTransitionError> => {
  const to = ITEM_TRANSITIONS[action][from];
  return to === undefined
    ? Effect.fail(new ItemTransitionError({ from, action }))
    : Effect.succeed(to);
};
