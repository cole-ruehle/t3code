import {
  type PermissionChoice,
  permissionChoiceChanges,
  permissionReviewChoices,
  savedPermissionChoice,
} from "@t3tools/client-runtime/state/permissions";
import { type EnvironmentId, type Item, ItemId, type PermissionRule } from "@t3tools/contracts";
import { T, useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { useEnvironmentQuery } from "../../../state/query";
import { permissionEnvironment } from "../../../state/permissions";
import { workItemEnvironment } from "../../../state/workItems";
import { useItemAct } from "../itemActions";

const NO_INPUT = {};
const noRules: ReadonlyArray<PermissionRule> = [];

function useChoiceLabels(): Record<PermissionChoice, string> {
  const gt = useGT();
  return {
    allow: gt({ context: "permission rule: approve without asking" })`Allow`,
    allow_project: gt`Allow in this project`,
    ask: gt({ context: "permission rule: needs the person live, every time" })`Ask every time`,
    deny: gt({ context: "permission rule: refuse without asking" })`Deny`,
  };
}

/** Requests denied while nobody had decided on them, each set to a rule here. */
export function PermissionReviewBody(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Item;
  readonly disabled: boolean;
}) {
  const { environmentId, item } = props;
  const gt = useGT();
  const labels = useChoiceLabels();
  const act = useItemAct();
  const review = useEnvironmentQuery(
    workItemEnvironment.permissionReview({ environmentId, input: { id: ItemId.make(item.id) } }),
  ).data;
  const rules =
    useEnvironmentQuery(permissionEnvironment.permissionRules({ environmentId, input: NO_INPUT }))
      .data ?? noRules;
  const [choices, setChoices] = useState<Record<string, PermissionChoice>>({});
  const [busy, setBusy] = useState(false);
  const open = item.status === "needs_you";
  const locked = !open || props.disabled || busy;
  const entries = review?.entries ?? [];
  const changes = entries.flatMap((entry) => {
    const choice = choices[entry.signature];
    return choice === undefined ? [] : permissionChoiceChanges(entry, choice);
  });
  const saveRules = async () => {
    setBusy(true);
    const result = await act(environmentId, item.id, { type: "setPermissionRules", changes });
    if (result._tag === "Success") setChoices({});
    setBusy(false);
  };
  const rerun = async () => {
    setBusy(true);
    await act(environmentId, item.id, { type: "rerunBlocked" });
    setBusy(false);
  };

  return (
    <View className="gap-3">
      <Text className="px-1 text-sm text-foreground-muted">
        <T>
          These were denied while you were away because no rule covered them. Set a rule, save, then
          re-run to let the blocked threads continue.
        </T>
      </Text>
      {entries.map((entry) => {
        const selected = choices[entry.signature] ?? savedPermissionChoice(rules, entry);
        return (
          <View key={entry.signature} className="gap-2 rounded-2xl bg-grouped-card p-4">
            <Text selectable className="font-mono text-xs text-foreground">
              {entry.signature}
              <Text className="text-xs text-foreground-muted">{`  ×${entry.count}`}</Text>
            </Text>
            {entry.example ? (
              <Text
                selectable
                className="rounded-lg bg-subtle px-2 py-1 font-mono text-xs"
                numberOfLines={3}
              >
                {entry.example}
              </Text>
            ) : null}
            <Text className="text-xs text-foreground-muted" numberOfLines={2}>
              {entry.threads.map((thread) => thread.title || thread.threadId).join(" · ")}
            </Text>
            <View
              accessibilityLabel={gt`Rule for ${{ signature: entry.signature }}`}
              className="flex-row flex-wrap gap-2"
            >
              {permissionReviewChoices(entry).map((choice) => (
                <Chip
                  key={choice}
                  size="small"
                  label={labels[choice]}
                  selected={selected === choice}
                  disabled={locked}
                  onPress={() =>
                    setChoices((current) => ({ ...current, [entry.signature]: choice }))
                  }
                />
              ))}
            </View>
          </View>
        );
      })}
      {open && !props.disabled ? (
        <View className="flex-row flex-wrap gap-2">
          <Button
            label={gt({ context: "verb, save the chosen permission rules" })`Save rules`}
            disabled={busy || changes.length === 0}
            onPress={() => void saveRules()}
          />
          <Button
            label={gt({ context: "verb, let threads retry what was denied" })`Re-run blocked steps`}
            tone="primary"
            disabled={busy}
            onPress={() => void rerun()}
          />
        </View>
      ) : null}
    </View>
  );
}
