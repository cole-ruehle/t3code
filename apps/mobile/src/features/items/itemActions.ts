import * as ThreadUndo from "@t3tools/client-runtime/state/thread-undo";
import { resolveSnoozePresets } from "@t3tools/client-runtime/state/thread-settled";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentItem } from "@t3tools/client-runtime/state/work-items";
import { type EnvironmentId, type ItemAction, ItemId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";

import * as Dialog from "../../components/ui/Dialog";
import { useAtomCommand } from "../../state/use-atom-command";
import { workItemEnvironment } from "../../state/workItems";
import { withThreadDismissal } from "../home/thread-dismissal";
import { showThreadUndoNotice } from "../home/thread-undo-notice";
import { itemKey } from "./itemPresentation";

/** Acts on an Item, telling me when the server refuses. */
export function useItemAct() {
  const gt = useGT();
  const act = useAtomCommand(workItemEnvironment.actOnItem, { reportFailure: false });
  return async (environmentId: EnvironmentId, itemId: string, action: ItemAction) => {
    const result = await act({ environmentId, input: { id: ItemId.make(itemId), action } });
    if (result._tag === "Failure" && !isAtomCommandInterrupted(result)) {
      Dialog.alert(gt`Could not update the item`, String(squashAtomCommandFailure(result)));
    }
    return result;
  };
}

/** Snooze and Dismiss from a row or the Item screen: the row leaves, and Home offers Undo. */
export function useItemTriage() {
  const gt = useGT();
  const resolve = useMessages();
  const act = useItemAct();
  const triage = async (
    item: Pick<EnvironmentItem, "environmentId" | "id">,
    action: ItemAction,
    undo: ItemAction,
    notice: "SnoozedItem" | "DismissedItem",
  ) => {
    const key = itemKey(item);
    const claim = ThreadUndo.begin("item", key);
    const result = await withThreadDismissal(
      key,
      () => act(item.environmentId, item.id, action),
      (done) => done._tag === "Success",
    );
    if (result._tag !== "Success") {
      claim.finish();
      return false;
    }
    showThreadUndoNotice({
      action: notice,
      claim,
      undo: async () => {
        await act(item.environmentId, item.id, undo);
      },
    });
    return true;
  };
  return {
    dismiss: (item: Pick<EnvironmentItem, "environmentId" | "id">) =>
      triage(item, { type: "dismiss" }, { type: "restore" }, "DismissedItem"),
    /** Asks when to wake it; `onSnoozed` runs once a time is picked and saved. */
    snooze: (item: Pick<EnvironmentItem, "environmentId" | "id">, onSnoozed?: () => void) =>
      Dialog.choose(
        gt`Snooze until`,
        resolveSnoozePresets(new Date(), {}, resolve).map((preset) => ({
          text: [preset.label, preset.whenLabel].filter(Boolean).join(" · "),
          onPress: () =>
            void triage(
              item,
              { type: "snooze", until: preset.snoozedUntil },
              { type: "unsnooze" },
              "SnoozedItem",
            ).then((snoozed) => {
              if (snoozed) onSnoozed?.();
            }),
        })),
      ),
  };
}
