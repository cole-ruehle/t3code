import { useAtomValue } from "@effect/atom-react";
import {
  createEnvironmentItemsAtom,
  createWorkItemEnvironmentAtoms,
  type EnvironmentItem,
  findThreadItem,
} from "@t3tools/client-runtime/state/work-items";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";

import { connectionAtomRuntime } from "../connection/runtime";
import { connectedEnvironmentIdsAtom } from "./presentation";

export const workItemEnvironment = createWorkItemEnvironmentAtoms(connectionAtomRuntime);

const environmentItemsAtom = createEnvironmentItemsAtom(
  workItemEnvironment.workItemsLive,
  connectedEnvironmentIdsAtom,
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
