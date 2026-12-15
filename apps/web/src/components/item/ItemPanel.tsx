import { useAtomValue } from "@effect/atom-react";
import { type EnvironmentId, ItemId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T } from "gt-react";

import { workItemEnvironment } from "~/state/workItems";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "../ui/empty";
import { ItemActions } from "./ItemActions";
import { ItemContext } from "./ItemContext";
import { ItemDecisionBody } from "./ItemDecisionBody";
import { ItemDraftEditor } from "./ItemDraftEditor";
import { ItemHeader } from "./ItemHeader";
import { ItemInviteBody } from "./ItemInviteBody";
import { ItemPermissionReviewBody } from "./ItemPermissionReviewBody";
import { ItemPruneBody } from "./ItemPruneBody";
import { ItemTimeline } from "./ItemTimeline";

/** One Item, read in full on open; every write to it refetches through its live summary. */
export function ItemPanel(props: { environmentId: EnvironmentId; itemId: string }) {
  const { environmentId } = props;
  const result = useAtomValue(
    workItemEnvironment.workItem({ environmentId, input: { id: ItemId.make(props.itemId) } }),
  );
  const canAct = useAtomValue(workItemEnvironment.actOnItem.permissionAtom(environmentId));
  const detail = AsyncResult.getOrElse(result, () => null);

  if (detail === null) {
    if (!AsyncResult.isFailure(result)) return null;
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>
            <T>Item unavailable</T>
          </EmptyTitle>
          <EmptyDescription>
            <T>It may have been removed, or its environment is offline.</T>
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  const { item, events } = detail;
  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="flex flex-col gap-4 p-4">
        <ItemHeader item={item} />
        <ItemContext environmentId={environmentId} item={item} />
        {item.kind === "invite" && item.externalRef?.type === "email" ? (
          <ItemInviteBody
            key={item.id}
            environmentId={environmentId}
            item={item}
            disabled={!canAct}
          />
        ) : null}
        {item.kind === "reply" ? (
          <ItemDraftEditor
            key={item.id}
            environmentId={environmentId}
            item={item}
            readOnly={!canAct}
          />
        ) : null}
        {item.externalRef?.type === "runtime_request" ? (
          <ItemDecisionBody
            key={item.id}
            environmentId={environmentId}
            item={item}
            request={item.externalRef}
            disabled={!canAct}
          />
        ) : null}
        {item.externalRef?.type === "prune" ? (
          <ItemPruneBody
            key={item.id}
            environmentId={environmentId}
            item={item}
            entries={item.externalRef.entries}
            disabled={!canAct}
          />
        ) : null}
        {item.kind === "permission_review" ? (
          <ItemPermissionReviewBody
            key={item.id}
            environmentId={environmentId}
            item={item}
            disabled={!canAct}
          />
        ) : null}
        {item.status === "done" && item.outcome ? (
          <p className="text-sm whitespace-pre-wrap">{item.outcome}</p>
        ) : null}
        <ItemActions environmentId={environmentId} item={item} disabled={!canAct} />
        <ItemTimeline environmentId={environmentId} item={item} events={events} />
      </div>
    </div>
  );
}
