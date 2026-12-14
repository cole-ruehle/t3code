import { useAtomValue } from "@effect/atom-react";
import { createWorkItemEnvironmentAtoms } from "@t3tools/client-runtime/state/work-items";
import type { EnvironmentId, ItemSummary, ThreadId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSummaries } from "./presentation";

export const workItemEnvironment = createWorkItemEnvironmentAtoms(connectionAtomRuntime);

export type EnvironmentItem = ItemSummary & { readonly environmentId: EnvironmentId };

const NO_INPUT = {};
const noItems: ReadonlyArray<ItemSummary> = [];

/** Every connected environment's live Items in one list; a server without Items adds none. */
const environmentItemsAtom = Atom.make((get): ReadonlyArray<EnvironmentItem> =>
  get(environmentSummaries.connectedEnvironmentIdsAtom).flatMap((environmentId) =>
    AsyncResult.getOrElse(
      get(workItemEnvironment.workItemsLive({ environmentId, input: NO_INPUT })),
      () => noItems,
    ).map((item) => ({ ...item, environmentId })),
  ),
).pipe(Atom.withLabel("web-environment-items"));

export function useEnvironmentItems(): ReadonlyArray<EnvironmentItem> {
  return useAtomValue(environmentItemsAtom);
}

/** The Item a thread belongs to, if any. */
export function useThreadItem(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): EnvironmentItem | null {
  return (
    useEnvironmentItems().find(
      (item) => item.environmentId === environmentId && item.threadIds.includes(threadId),
    ) ?? null
  );
}
