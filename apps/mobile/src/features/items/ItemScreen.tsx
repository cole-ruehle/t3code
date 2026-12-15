import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { itemUndoSendDeadline } from "@t3tools/client-runtime/state/work-items";
import {
  type EnvironmentId,
  type Item,
  type ItemAction,
  type ItemDetail,
  ITEM_TRANSITIONS,
  type ItemTransition,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import { T, useGT, useMessages } from "gt-react-native";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useDeadlinePassed } from "../../lib/clock";
import { useThreadShell } from "../../state/entities";
import { workItemEnvironment } from "../../state/workItems";
import { useOpenThread } from "../threads/thread-inspector-navigation";
import { DecisionBody } from "./bodies/DecisionBody";
import { InviteBody } from "./bodies/InviteBody";
import { ItemContextSection } from "./bodies/ItemContextSection";
import { PermissionReviewBody } from "./bodies/PermissionReviewBody";
import { PruneBody } from "./bodies/PruneBody";
import { ReplyBody } from "./bodies/ReplyBody";
import { useItemAct, useItemTriage } from "./itemActions";
import { ITEM_SOURCE_ICONS, itemKindLabel, itemStatusLabel } from "./itemPresentation";

export function ItemScreen(props: {
  readonly environmentId: EnvironmentId;
  readonly detail: ItemDetail;
}) {
  const { environmentId } = props;
  const { item } = props.detail;
  const insets = useSafeAreaInsets();
  const canAct = useAtomValue(workItemEnvironment.actOnItem.permissionAtom(environmentId));
  const disabled = !canAct;
  return (
    <ScreenScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="interactive"
      contentContainerClassName="gap-4 px-4 pt-3"
      contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
    >
      <ItemHeader item={item} />
      <ItemContextSection environmentId={environmentId} item={item} />
      {item.kind === "invite" && item.externalRef?.type === "email" ? (
        <InviteBody environmentId={environmentId} item={item} disabled={disabled} />
      ) : null}
      {item.kind === "reply" ? (
        <ReplyBody environmentId={environmentId} item={item} readOnly={disabled} />
      ) : null}
      {item.externalRef?.type === "runtime_request" ? (
        <DecisionBody
          environmentId={environmentId}
          item={item}
          request={item.externalRef}
          disabled={disabled}
        />
      ) : null}
      {item.externalRef?.type === "prune" ? (
        <PruneBody
          environmentId={environmentId}
          item={item}
          entries={item.externalRef.entries}
          disabled={disabled}
        />
      ) : null}
      {item.kind === "permission_review" ? (
        <PermissionReviewBody environmentId={environmentId} item={item} disabled={disabled} />
      ) : null}
      {item.status === "done" && item.outcome ? (
        <Text selectable className="text-sm text-foreground">
          {item.outcome}
        </Text>
      ) : null}
      {disabled ? null : <ItemActions environmentId={environmentId} item={item} />}
      <ItemThreads environmentId={environmentId} threadIds={item.threadIds} />
    </ScreenScrollView>
  );
}

function ItemHeader({ item }: { readonly item: Item }) {
  const resolve = useMessages();
  return (
    <View className="gap-2">
      <View className="flex-row items-center gap-2">
        <SymbolView
          name={ITEM_SOURCE_ICONS[item.source]}
          size={14}
          tintColorClassName="accent-icon-muted"
        />
        <Text className="text-xs font-t3-medium text-foreground-muted">
          {itemKindLabel({ ...item, hasDraft: item.draft !== null }, resolve)}
          {" · "}
          {itemStatusLabel(item.status, resolve)}
        </Text>
      </View>
      <Text selectable className="text-xl font-t3-bold leading-7 text-foreground">
        {item.title}
      </Text>
      {item.need ? (
        <View className="flex-row items-baseline gap-2">
          <Text className="text-2xs font-t3-medium text-foreground-muted uppercase">
            <T context="what an Item needs from me">Need</T>
          </Text>
          <Text selectable className="min-w-0 flex-1 text-sm text-foreground">
            {item.need}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/** The actions the lifecycle allows from the Item's status, nothing else. */
function ItemActions(props: { readonly environmentId: EnvironmentId; readonly item: Item }) {
  const { environmentId, item } = props;
  const gt = useGT();
  const navigation = useNavigation();
  const act = useItemAct();
  const triage = useItemTriage();
  const undoDeadline = itemUndoSendDeadline(item);
  const undoClosed = useDeadlinePassed(undoDeadline);
  const allowed = (action: ItemTransition) => ITEM_TRANSITIONS[action][item.status] !== undefined;
  const run = (action: ItemAction) => void act(environmentId, item.id, action);
  // Home is under this screen and shows Undo once the Item leaves.
  const leave = () => {
    if (navigation.canGoBack()) navigation.goBack();
  };
  const target = { environmentId, id: item.id };
  const answeredInBody =
    item.externalRef?.type === "runtime_request" || item.externalRef?.type === "prune";

  const buttons = [
    undoDeadline !== null && !undoClosed && (
      <Button
        key="undoSend"
        label={gt({ context: "verb, take back a reply just sent" })`Undo send`}
        tone="primary"
        onPress={() => run({ type: "undoSend" })}
      />
    ),
    item.flag === "failed" && item.status === "needs_you" && (
      <Button
        key="retry"
        label={gt({ context: "verb, run a failed task again" })`Retry`}
        tone="primary"
        onPress={() => run({ type: "retry" })}
      />
    ),
    allowed("complete") && !answeredInBody && (
      <Button
        key="complete"
        label={gt({ context: "verb, mark an Item finished" })`Mark done`}
        onPress={() => run({ type: "complete" })}
      />
    ),
    allowed("snooze") && (
      <Button
        key="snooze"
        label={gt({ context: "verb" })`Snooze`}
        icon="clock"
        onPress={() => triage.snooze(target, leave)}
      />
    ),
    allowed("unsnooze") && (
      <Button
        key="unsnooze"
        label={gt({ context: "verb, wake a snoozed Item" })`Wake`}
        onPress={() => run({ type: "unsnooze" })}
      />
    ),
    (item.externalRef?.type === "slack" || item.externalRef?.type === "email") && (
      <Button
        key="saveToLibrary"
        label={gt({
          context: "verb, save the Item's conversation as a reference in the library",
        })`Save to library`}
        onPress={() => run({ type: "saveToLibrary" })}
      />
    ),
    allowed("dismiss") && (
      <Button
        key="dismiss"
        label={gt({ context: "verb" })`Dismiss`}
        tone="text"
        onPress={() => void triage.dismiss(target).then((dismissed) => dismissed && leave())}
      />
    ),
    allowed("restore") && (
      <Button
        key="restore"
        label={gt({ context: "verb, bring back a dismissed Item" })`Restore`}
        onPress={() => run({ type: "restore" })}
      />
    ),
    // A sent reply comes back through Undo, not Reopen; an answered invite is answered again.
    allowed("reopen") &&
      item.kind !== "invite" &&
      !(item.externalRef?.type === "slack" && item.externalRef.sent) && (
        <Button
          key="reopen"
          label={gt({ context: "verb" })`Reopen`}
          onPress={() => run({ type: "reopen" })}
        />
      ),
  ].filter(Boolean);
  if (buttons.length === 0) return null;
  return <View className="flex-row flex-wrap gap-2">{buttons}</View>;
}

function ItemThreads(props: {
  readonly environmentId: EnvironmentId;
  readonly threadIds: ReadonlyArray<ThreadId>;
}) {
  if (props.threadIds.length === 0) return null;
  return (
    <View className="gap-2">
      <Text className="px-1 text-xs font-t3-medium text-foreground-muted">
        <T>Threads</T>
      </Text>
      {props.threadIds.map((threadId) => (
        <ItemThreadRow key={threadId} environmentId={props.environmentId} threadId={threadId} />
      ))}
    </View>
  );
}

function ItemThreadRow(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
}) {
  const gt = useGT();
  const openThread = useOpenThread();
  const shell = useThreadShell(scopeThreadRef(props.environmentId, props.threadId));
  const title = shell?.title || gt`Untitled thread`;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`Open thread ${{ title }}`}
      onPress={() => openThread(props)}
      className="flex-row items-center gap-2 rounded-2xl bg-grouped-card p-3 active:opacity-70"
    >
      <SymbolView name="bubble.left" size={15} tintColorClassName="accent-icon-muted" />
      <Text className="min-w-0 flex-1 text-sm" numberOfLines={2}>
        {title}
      </Text>
      <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
    </Pressable>
  );
}
