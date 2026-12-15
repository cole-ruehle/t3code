import { useAtomValue } from "@effect/atom-react";
import {
  createEnvironmentItemsAtom,
  createWorkItemEnvironmentAtoms,
  type EnvironmentItem,
  findThreadItem,
} from "@t3tools/client-runtime/state/work-items";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { environmentSummaries } from "./presentation";

export const workItemEnvironment = createWorkItemEnvironmentAtoms(connectionAtomRuntime);

export type { EnvironmentItem };

const environmentItemsAtom = createEnvironmentItemsAtom(
  workItemEnvironment.workItemsLive,
  environmentSummaries.connectedEnvironmentIdsAtom,
);

export function useEnvironmentItems(): ReadonlyArray<EnvironmentItem> {
  return useAtomValue(environmentItemsAtom);
}

export function useThreadItem(
  environmentId: EnvironmentId,
  threadId: ThreadId,
): EnvironmentItem | null {
  return findThreadItem(useEnvironmentItems(), environmentId, threadId);
}
