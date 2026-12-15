import { partitionHomeItems } from "@t3tools/client-runtime/state/home-ordering";
import type { EnvironmentItem } from "@t3tools/client-runtime/state/work-items";
import { StackActions, useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { useNowMinuteMs } from "../../lib/clock";
import { useEnvironmentItems } from "../../state/workItems";
import { ItemRow } from "./ItemRow";

/**
 * Items waiting on me across every connected environment, most urgent first. Hidden when there
 * are none, which is also what a server without Items shows.
 */
export function NeedsYouSection() {
  const gt = useGT();
  const navigation = useNavigation();
  const now = useNowMinuteMs();
  const { needsYou } = partitionHomeItems(useEnvironmentItems(), now);
  if (needsYou.length === 0) return null;
  const open = (item: EnvironmentItem) =>
    navigation.dispatch(
      StackActions.push("Item", { environmentId: item.environmentId, itemId: item.id }),
    );
  return (
    <View className="gap-2 px-4 pt-1 pb-4">
      <Text
        accessibilityRole="header"
        className="px-1 text-xs font-t3-medium text-foreground-muted"
      >
        {gt`Needs you · ${{ count: needsYou.length }}`}
      </Text>
      <View>
        {needsYou.map((item, index) => (
          <ItemRow
            key={`${item.environmentId}:${item.id}`}
            item={item}
            now={now}
            isFirst={index === 0}
            isLast={index === needsYou.length - 1}
            onOpen={open}
          />
        ))}
      </View>
    </View>
  );
}
