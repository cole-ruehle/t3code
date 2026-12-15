import {
  buildPendingUserInputAnswers,
  isPendingUserInputOptionSelected,
  type PendingUserInputDraftAnswer,
  setPendingUserInputCustomAnswer,
  togglePendingUserInputOptionSelection,
} from "@t3tools/client-runtime/state/pending-user-input";
import type { EnvironmentId, Item, ItemAction, ItemExternalRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { Chip } from "../../../components/ui/Chip";
import { useItemAct } from "../itemActions";

type RuntimeRequestRef = Extract<ItemExternalRef, { type: "runtime_request" }>;

/** What a waiting agent asked, answered here the same way as in its thread. */
export function DecisionBody(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Item;
  readonly request: RuntimeRequestRef;
  readonly disabled: boolean;
}) {
  const { request } = props;
  const gt = useGT();
  const act = useItemAct();
  const [drafts, setDrafts] = useState<Record<string, PendingUserInputDraftAnswer>>({});
  const [busy, setBusy] = useState(false);
  const open = props.item.status === "needs_you";
  const locked = !open || props.disabled || busy;
  const questions = request.questions ?? [];
  const answers = buildPendingUserInputAnswers(questions, drafts);
  const run = async (action: ItemAction) => {
    setBusy(true);
    await act(props.environmentId, props.item.id, action);
    setBusy(false);
  };

  return (
    <View className="gap-3 rounded-2xl bg-grouped-card p-4">
      {request.tool ? <Text className="text-xs text-foreground-muted">{request.tool}</Text> : null}
      {request.detail ? (
        <Text selectable className="rounded-lg bg-subtle px-2 py-1.5 font-mono text-xs">
          {request.detail}
        </Text>
      ) : null}
      {questions.map((question) => (
        <View key={question.id} className="gap-2">
          <Text className="text-sm font-t3-medium text-foreground">{question.question}</Text>
          {question.options.length > 0 ? (
            <View className="flex-row flex-wrap gap-2">
              {question.options.map((option) => {
                const value = option.value ?? option.label;
                return (
                  <Chip
                    key={value}
                    label={option.label}
                    disabled={locked}
                    selected={isPendingUserInputOptionSelected(
                      question,
                      drafts[question.id],
                      value,
                    )}
                    onPress={() =>
                      setDrafts((current) => ({
                        ...current,
                        [question.id]: togglePendingUserInputOptionSelection(
                          question,
                          current[question.id],
                          value,
                        ),
                      }))
                    }
                  />
                );
              })}
            </View>
          ) : null}
          {question.allowCustomAnswer === false ? null : (
            <TextInput
              multiline
              editable={!locked}
              value={drafts[question.id]?.customAnswer ?? ""}
              accessibilityLabel={gt`Your answer`}
              placeholder={gt`Your answer`}
              onChangeText={(text) =>
                setDrafts((current) => ({
                  ...current,
                  [question.id]: setPendingUserInputCustomAnswer(
                    question,
                    current[question.id],
                    text,
                  ),
                }))
              }
            />
          )}
        </View>
      ))}
      {open && !props.disabled ? (
        <View className="flex-row flex-wrap gap-2">
          {request.requestKind === "user_input" ? (
            <Button
              label={gt({ context: "verb, send answers to an agent's question" })`Answer`}
              tone="primary"
              loading={busy}
              disabled={busy || answers === null}
              onPress={() => {
                if (answers) void run({ type: "answer", answers });
              }}
            />
          ) : (
            <>
              <Button
                label={gt({
                  context: "verb, allow an agent's request this one time",
                })`Approve once`}
                tone="primary"
                disabled={busy}
                onPress={() => void run({ type: "approve" })}
              />
              {request.signature ? (
                <Button
                  label={gt({
                    context: "verb, approve and keep allowing this kind of request",
                  })`Always allow`}
                  accessibilityHint={request.signature}
                  disabled={busy}
                  onPress={() => void run({ type: "alwaysAllow" })}
                />
              ) : null}
              <Button
                label={gt({ context: "verb, refuse an agent's request" })`Deny`}
                tone="danger"
                disabled={busy}
                onPress={() => void run({ type: "deny" })}
              />
            </>
          )}
        </View>
      ) : null}
    </View>
  );
}
