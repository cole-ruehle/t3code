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

/** The Item a thread belongs to, if any: the one it works on before the decisions it raised. */
export function useThreadItem(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): EnvironmentItem | null {
  const linked = useEnvironmentItems().filter(
    (item) => item.environmentId === environmentId && item.threadIds.includes(threadId),
  );
  return linked.find((item) => item.kind !== "decision") ?? linked[0] ?? null;
}
