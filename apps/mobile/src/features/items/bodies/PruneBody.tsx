import type { EnvironmentId, Item, ItemPruneEntry } from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { SelectionRow } from "../../../components/ui/SelectionRow";
import { useItemAct } from "../itemActions";

/** Library entries an agent proposes to delete; only the ones left checked are removed. */
export function PruneBody(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Item;
  readonly entries: ReadonlyArray<ItemPruneEntry>;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const act = useItemAct();
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const open = props.item.status === "needs_you";
  const ids = props.entries.map((entry) => entry.id).filter((id) => !unchecked.has(id));
  const remove = async () => {
    setBusy(true);
    await act(props.environmentId, props.item.id, { type: "approve", ids });
    setBusy(false);
  };

  return (
    <View className="gap-3">
      <Text className="px-1 text-sm text-foreground-muted">
        <T>Deleting is permanent. Uncheck anything you want to keep.</T>
      </Text>
      <View>
        {props.entries.map((entry, index) => (
          <SelectionRow
            key={entry.id}
            role="checkbox"
            title={entry.title}
            subtitle={entry.reason}
            selected={!unchecked.has(entry.id)}
            disabled={!open || props.disabled || busy}
            isFirst={index === 0}
            isLast={index === props.entries.length - 1}
            onPress={() =>
              setUnchecked((current) => {
                const next = new Set(current);
                if (next.has(entry.id)) next.delete(entry.id);
                else next.add(entry.id);
                return next;
              })
            }
          />
        ))}
      </View>
      {open && !props.disabled ? (
        <Button
          label={gt`Remove ${{ count: ids.length }} from the library`}
          tone="danger"
          loading={busy}
          disabled={busy || ids.length === 0}
          onPress={() => void remove()}
        />
      ) : null}
    </View>
  );
}
