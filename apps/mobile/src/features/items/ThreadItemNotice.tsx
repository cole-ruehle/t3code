import { StackActions, useNavigation } from "@react-navigation/native";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { useThreadItem } from "../../state/workItems";

/** "Part of" an Item, above a thread's composer, so a push that opened the thread leads to it. */
export function ThreadItemNotice(props: { readonly threadRef: ScopedThreadRef }) {
  const gt = useGT();
  const navigation = useNavigation();
  const item = useThreadItem(props.threadRef.environmentId, props.threadRef.threadId);
  if (item === null) return null;
  return (
    <View className="px-4 pb-3">
      <View className="flex-row items-center gap-3 rounded-2xl border border-border bg-card px-3.5 py-2">
        <SymbolView name="tray.and.arrow.down" size={15} tintColorClassName="accent-icon-muted" />
        <Text className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
          <T context="the Item a thread belongs to">Part of:</T>{" "}
          <Text className="text-sm font-t3-medium">{item.title}</Text>
        </Text>
        <Button
          size="compact"
          tone="text"
          label={gt`Open item`}
          onPress={() =>
            navigation.dispatch(
              StackActions.push("Item", { environmentId: item.environmentId, itemId: item.id }),
            )
          }
        />
      </View>
    </View>
  );
}
