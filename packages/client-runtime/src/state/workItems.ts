import {
  type EnvironmentId,
  type ItemStreamEvent,
  type ItemSummary,
  ITEM_UNDO_SEND_MS,
  type ThreadId,
  WS_METHODS,
} from "@t3tools/contracts";
import * as Stream from "effect/Stream";
import { AsyncResult, Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

const noItems: ReadonlyArray<ItemSummary> = [];
const NO_INPUT = {};

export type EnvironmentItem = ItemSummary & { readonly environmentId: EnvironmentId };

// The server sends Items newest-changed first, and each delta is the newest change.
const applyItemStreamEvent = (
  items: ReadonlyArray<ItemSummary>,
  event: ItemStreamEvent,
): ReadonlyArray<ItemSummary> =>
  event.type === "snapshot"
    ? event.items
    : [event.item, ...items.filter((item) => item.id !== event.item.id)];

/** Items in an environment: a live summary list, one Item on demand, and the commands on them. */
export function createWorkItemEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const workItemsLive = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:items:live",
    tag: WS_METHODS.itemsSubscribe,
    transform: (stream) =>
      stream.pipe(
        Stream.scan(() => noItems, applyItemStreamEvent),
        Stream.drop(1),
      ),
  });
  // An Item's live summary changes with every write, so the full Item refetches after each one.
  const itemChanged = Atom.family((key: string) => {
    const [environmentId, id] = JSON.parse(key) as [EnvironmentId, string];
    return Atom.make(
      (get) =>
        AsyncResult.getOrElse(get(workItemsLive({ environmentId, input: {} })), () => noItems).find(
          (item) => item.id === id,
        )?.updatedAt ?? null,
    );
  });
  return {
    workItemsLive,
    workItem: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:items:get",
      tag: WS_METHODS.itemsGet,
      refreshTrigger: ({ environmentId, input }) =>
        itemChanged(JSON.stringify([environmentId, input.id])),
    }),
    /** What a Permission review Item lists; each denial it collects changes the Item. */
    permissionReview: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:items:permission-review",
      tag: WS_METHODS.permissionsReview,
      refreshTrigger: ({ environmentId, input }) =>
        itemChanged(JSON.stringify([environmentId, input.id])),
    }),
    /** A Slack Item's conversation, read live from Slack; sending or undoing changes it. */
    slackThread: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:items:slack-thread",
      tag: WS_METHODS.slackThreadContext,
      refreshTrigger: ({ environmentId, input }) =>
        itemChanged(JSON.stringify([environmentId, input.itemId])),
    }),
    /** An email Item's thread, read live from the mailbox; sending changes it. */
    emailThread: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:items:email-thread",
      tag: WS_METHODS.emailThreadContext,
      refreshTrigger: ({ environmentId, input }) =>
        itemChanged(JSON.stringify([environmentId, input.itemId])),
    }),
    /** An invite Item's meeting and known conflicts; answering or an organizer's change refetches it. */
    invite: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:items:invite",
      tag: WS_METHODS.emailInviteContext,
      refreshTrigger: ({ environmentId, input }) =>
        itemChanged(JSON.stringify([environmentId, input.itemId])),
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

/** Every connected environment's live Items in one list; a server without Items adds none. */
export function createEnvironmentItemsAtom(
  workItemsLive: ReturnType<typeof createWorkItemEnvironmentAtoms>["workItemsLive"],
  connectedEnvironmentIdsAtom: Atom.Atom<ReadonlyArray<EnvironmentId>>,
) {
  return Atom.make((get): ReadonlyArray<EnvironmentItem> =>
    get(connectedEnvironmentIdsAtom).flatMap((environmentId) =>
      AsyncResult.getOrElse(
        get(workItemsLive({ environmentId, input: NO_INPUT })),
        () => noItems,
      ).map((item) => ({ ...item, environmentId })),
    ),
  ).pipe(Atom.withLabel("environment-items"));
}

/** The Item a thread belongs to, if any: the one it works on before the decisions it raised. */
export function findThreadItem(
  items: ReadonlyArray<EnvironmentItem>,
  environmentId: EnvironmentId,
  threadId: ThreadId,
): EnvironmentItem | null {
  const linked = items.filter(
    (item) => item.environmentId === environmentId && item.threadIds.includes(threadId),
  );
  return linked.find((item) => item.kind !== "decision") ?? linked[0] ?? null;
}

/** When a reply I just sent can no longer be taken back; null when there is nothing to undo. */
export const itemUndoSendDeadline = (item: Pick<ItemSummary, "status" | "externalRef">) =>
  item.status === "done" && item.externalRef?.type === "slack" && item.externalRef.sent
    ? Date.parse(item.externalRef.sent.at) + ITEM_UNDO_SEND_MS
    : null;
