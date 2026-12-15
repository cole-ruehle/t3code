import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, ItemId } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppBar } from "../../components/ui/AppBar";
import { EmptyState } from "../../components/ui/EmptyState";
import { useEnvironmentQuery } from "../../state/query";
import { workItemEnvironment } from "../../state/workItems";
import { ItemScreen } from "./ItemScreen";

export type ItemParams = {
  readonly environmentId: string;
  readonly itemId: string;
};

/** One Item, read in full on open; every write to it refetches through its live summary. */
export function ItemRouteScreen({ route }: StaticScreenProps<ItemParams>) {
  const gt = useGT();
  const navigation = useNavigation();
  const environmentId = EnvironmentId.make(route.params.environmentId);
  const query = useEnvironmentQuery(
    workItemEnvironment.workItem({
      environmentId,
      input: { id: ItemId.make(route.params.itemId) },
    }),
  );
  const detail = query.data;
  return (
    <View className="flex-1 bg-screen">
      <AppBar
        title={detail?.item.title ?? gt({ context: "noun, page title for one Item" })`Item`}
        onBack={() => {
          if (navigation.canGoBack()) navigation.goBack();
        }}
      />
      {detail !== null ? (
        <ItemScreen key={detail.item.id} environmentId={environmentId} detail={detail} />
      ) : query.error !== null && !query.isPending ? (
        <EmptyState
          variant="plain"
          title={gt`Item unavailable`}
          detail={gt`It may have been removed, or its environment is offline.`}
        />
      ) : (
        <AppActivityIndicator className="my-12" colorClassName="accent-icon" />
      )}
    </View>
  );
}
