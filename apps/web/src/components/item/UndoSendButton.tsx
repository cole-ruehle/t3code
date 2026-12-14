import {
  type EnvironmentId,
  ItemId,
  type ItemSummary,
  ITEM_UNDO_SEND_MS,
} from "@t3tools/contracts";
import { T } from "gt-react";
import { useEffect, useState } from "react";

import { useAtomCommand } from "~/state/use-atom-command";
import { workItemEnvironment } from "~/state/workItems";
import { Button } from "../ui/button";

const undoDeadline = (item: Pick<ItemSummary, "status" | "externalRef">) =>
  item.status === "done" && item.externalRef?.type === "slack" && item.externalRef.sent
    ? Date.parse(item.externalRef.sent.at) + ITEM_UNDO_SEND_MS
    : null;

/** "Undo" for a reply I just sent, shown until the server's undo window closes. */
export function UndoSendButton(props: {
  environmentId: EnvironmentId;
  item: Pick<ItemSummary, "id" | "status" | "externalRef">;
  disabled?: boolean;
}) {
  const act = useAtomCommand(workItemEnvironment.actOnItem);
  const deadline = undoDeadline(props.item);
  const [expired, setExpired] = useState<number | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the window closes on the wall clock, not on any render input
  useEffect(() => {
    if (deadline === null) return;
    const timer = setTimeout(() => setExpired(deadline), Math.max(0, deadline - Date.now()));
    return () => clearTimeout(timer);
  }, [deadline]);
  if (deadline === null || expired === deadline) return null;
  return (
    <Button
      size="xs"
      variant="outline"
      disabled={props.disabled}
      onClick={() =>
        void act({
          environmentId: props.environmentId,
          input: { id: ItemId.make(props.item.id), action: { type: "undoSend" } },
        })
      }
    >
      <T context="verb, take back a reply just sent">Undo</T>
    </Button>
  );
}
