import {
  type EnvironmentId,
  type Item,
  type ItemAction,
  ItemId,
  ITEM_TRANSITIONS,
  type ItemTransition,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { BookmarkPlusIcon, ChevronDownIcon } from "lucide-react";
import { useState } from "react";

import { getClientSettings } from "~/hooks/useSettings";
import { useAtomCommand } from "~/state/use-atom-command";
import { workItemEnvironment } from "~/state/workItems";
import { resolveSnoozePresets, type SnoozePreset } from "../Sidebar.snooze";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuItemDetail, MenuPopup, MenuTrigger } from "../ui/menu";
import { UndoSendButton } from "./UndoSendButton";

/** The actions the lifecycle allows from the Item's status, nothing else. */
export function ItemActions(props: {
  environmentId: EnvironmentId;
  item: Item;
  disabled: boolean;
}) {
  const gt = useGT();
  const resolve = useMessages();
  const act = useAtomCommand(workItemEnvironment.actOnItem);
  const [snoozePresets, setSnoozePresets] = useState<ReadonlyArray<SnoozePreset>>([]);
  const allowed = (action: ItemTransition) =>
    ITEM_TRANSITIONS[action][props.item.status] !== undefined;
  const run = (action: ItemAction) =>
    void act({
      environmentId: props.environmentId,
      input: { id: ItemId.make(props.item.id), action },
    });

  const buttons = [
    <UndoSendButton key="undoSend" environmentId={props.environmentId} item={props.item} />,
    props.item.flag === "failed" && props.item.status === "needs_you" && (
      <Button key="retry" size="sm" onClick={() => run({ type: "retry" })}>
        <T context="verb, run a failed task again">Retry</T>
      </Button>
    ),
    // An agent's open request or a prune is answered in its body, not closed by hand.
    allowed("complete") &&
      props.item.externalRef?.type !== "runtime_request" &&
      props.item.externalRef?.type !== "prune" && (
        <Button key="complete" size="sm" onClick={() => run({ type: "complete" })}>
          <T context="verb, mark an Item finished">Mark done</T>
        </Button>
      ),
    allowed("snooze") && (
      <Menu
        key="snooze"
        onOpenChange={(open) => {
          if (open) {
            setSnoozePresets(
              resolveSnoozePresets(
                new Date(),
                getClientSettings().timestampFormat,
                props.environmentId,
                resolve,
              ),
            );
          }
        }}
      >
        <MenuTrigger disabled={props.disabled} render={<Button size="sm" variant="outline" />}>
          <T context="verb">Snooze</T>
          <ChevronDownIcon aria-hidden />
        </MenuTrigger>
        <MenuPopup align="start">
          {snoozePresets.map((preset) => (
            <MenuItem
              key={preset.id}
              onClick={() => run({ type: "snooze", until: preset.snoozedUntil })}
            >
              <span className="flex-1">{preset.label}</span>
              <MenuItemDetail>{preset.whenLabel}</MenuItemDetail>
            </MenuItem>
          ))}
        </MenuPopup>
      </Menu>
    ),
    (props.item.externalRef?.type === "slack" || props.item.externalRef?.type === "email") && (
      <Button
        key="saveToLibrary"
        size="sm"
        variant="outline"
        onClick={() => run({ type: "saveToLibrary" })}
      >
        <BookmarkPlusIcon aria-hidden />
        <T context="verb, save the Item's conversation as a reference in the library">
          Save to library
        </T>
      </Button>
    ),
    allowed("unsnooze") && (
      <Button key="unsnooze" size="sm" variant="outline" onClick={() => run({ type: "unsnooze" })}>
        <T context="verb, wake a snoozed Item">Wake</T>
      </Button>
    ),
    allowed("dismiss") && (
      <Button key="dismiss" size="sm" variant="ghost" onClick={() => run({ type: "dismiss" })}>
        <T context="verb">Dismiss</T>
      </Button>
    ),
    allowed("restore") && (
      <Button key="restore" size="sm" variant="outline" onClick={() => run({ type: "restore" })}>
        <T context="verb, bring back a dismissed Item">Restore</T>
      </Button>
    ),
    // A sent reply comes back through Undo, not Reopen; an answered invite is answered again.
    allowed("reopen") &&
      props.item.kind !== "invite" &&
      !(props.item.externalRef?.type === "slack" && props.item.externalRef.sent) && (
        <Button key="reopen" size="sm" variant="outline" onClick={() => run({ type: "reopen" })}>
          <T context="verb">Reopen</T>
        </Button>
      ),
  ];
  return (
    <fieldset
      disabled={props.disabled}
      aria-label={gt`Item actions`}
      className="flex flex-wrap gap-1.5 empty:hidden"
    >
      {buttons}
    </fieldset>
  );
}
