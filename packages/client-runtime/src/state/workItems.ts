import { type ItemStreamEvent, type ItemSummary, WS_METHODS } from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const noItems: ReadonlyArray<ItemSummary> = [];

// The server sends Items newest-changed first, and each delta is the newest change.
const applyItemStreamEvent = (
  items: ReadonlyArray<ItemSummary>,
  event: ItemStreamEvent,
): ReadonlyArray<ItemSummary> =>
  event.type === "snapshot"
    ? event.items
    : [event.item, ...items.filter((item) => item.id !== event.item.id)];

/**
 * Items in an environment: a live summary list, one Item on demand, and the commands on them.
 * @public Home's UI is its first consumer, in a later slice.
 */
export function createWorkItemEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    workItemsLive: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:items:live",
      tag: WS_METHODS.itemsSubscribe,
      transform: (stream) =>
        stream.pipe(
          Stream.scan(() => noItems, applyItemStreamEvent),
          Stream.drop(1),
        ),
    }),
    workItem: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:items:get",
      tag: WS_METHODS.itemsGet,
    }),
    createItem: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:items:create",
      tag: WS_METHODS.itemsCreate,
    }),
    actOnItem: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:items:act",
      tag: WS_METHODS.itemsAct,
    }),
  };
}
