import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentItem } from "@t3tools/client-runtime/state/work-items";
import { useGT, useMessages } from "gt-react-native";
import { useWindowDimensions, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { RowPressable } from "../../components/ui/RowPressable";
import { cn } from "../../lib/cn";
import { relativeTime } from "../../lib/time";
import { workItemEnvironment } from "../../state/workItems";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { useItemTriage } from "./itemActions";
import { ITEM_SOURCE_ICONS, itemKey, itemKindLabel } from "./itemPresentation";

/** A Needs you row: tap opens the Item, swipe left dismisses it or snoozes it. */
export function ItemRow(props: {
  readonly item: EnvironmentItem;
  readonly now: number;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly onOpen: (item: EnvironmentItem) => void;
}) {
  const { item } = props;
  const gt = useGT();
  const resolve = useMessages();
  const { width: windowWidth } = useWindowDimensions();
  const canAct = useAtomValue(workItemEnvironment.actOnItem.permissionAtom(item.environmentId));
  const triage = useItemTriage();
  const kind = itemKindLabel(item, resolve);
  const row = (
    <RowPressable
      accessibilityRole="button"
      accessibilityLabel={`${item.title}, ${kind}`}
      accessibilityHint={canAct ? gt`Opens the item. Swipe left to dismiss or snooze.` : undefined}
      onPress={() => props.onOpen(item)}
      className={cn("bg-grouped-card", !props.isFirst && "border-t border-border-subtle")}
    >
      <View className="flex-row items-center gap-3 px-4 py-3">
        <SymbolView
          name={ITEM_SOURCE_ICONS[item.source]}
          size={16}
          tintColorClassName="accent-icon-muted"
        />
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-sm font-t3-medium text-foreground" numberOfLines={1}>
            {item.title}
          </Text>
          {item.need ? (
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {item.need}
            </Text>
          ) : null}
        </View>
        <View className="items-end gap-0.5">
          <Text className="text-2xs font-t3-medium text-warning-foreground">{kind}</Text>
          <Text className="text-2xs text-foreground-tertiary">
            {relativeTime(item.createdAt, props.now, resolve)}
          </Text>
        </View>
      </View>
    </RowPressable>
  );
  const containerStyle = {
    borderTopLeftRadius: props.isFirst ? 20 : 0,
    borderTopRightRadius: props.isFirst ? 20 : 0,
    borderBottomLeftRadius: props.isLast ? 20 : 0,
    borderBottomRightRadius: props.isLast ? 20 : 0,
    overflow: "hidden" as const,
  };
  if (!canAct) return <View style={containerStyle}>{row}</View>;
  return (
    <ThreadSwipeable
      threadKey={itemKey(item)}
      resetKey={itemKey(item)}
      backgroundColor="transparent"
      containerStyle={containerStyle}
      fullSwipeAction="primary"
      fullSwipeWidth={windowWidth - 32}
      onDelete={() => void triage.dismiss(item)}
      primaryAction={{
        accessibilityLabel: gt`Dismiss ${{ title: item.title }}`,
        icon: "xmark",
        label: gt({ context: "verb, swipe action that dismisses an item" })`Dismiss`,
        onPress: () => void triage.dismiss(item),
      }}
      secondaryAction={{
        accessibilityLabel: gt`Choose when to snooze ${{ title: item.title }}`,
        icon: "clock",
        label: gt({ context: "verb, swipe action that snoozes an item" })`Snooze`,
        onPress: () => triage.snooze(item),
      }}
      threadTitle={item.title}
    >
      {() => row}
    </ThreadSwipeable>
  );
}
