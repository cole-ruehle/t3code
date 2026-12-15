import { type EnvironmentId, type Item, ITEM_TRANSITIONS } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { useItemAct } from "../itemActions";

const SAVE_DELAY_MS = 600;

/**
 * The draft as I edit it, with Send and Redraft. `synced` is the text the server last had; a newer
 * server text (another client's edit, a redraft) replaces mine only while I have nothing unsaved.
 */
export function ReplyBody(props: {
  readonly environmentId: EnvironmentId;
  readonly item: Item;
  readonly readOnly: boolean;
}) {
  const { environmentId, item } = props;
  const gt = useGT();
  const act = useItemAct();
  const remote = item.draft?.text ?? "";
  const [draft, setDraft] = useState({ text: remote, synced: remote });
  const [busy, setBusy] = useState(false);
  if (remote !== draft.synced && draft.text === draft.synced) {
    setDraft({ text: remote, synced: remote });
  }
  const source = item.externalRef?.type;
  const sendable =
    (source === "slack" || source === "email") && ITEM_TRANSITIONS.send[item.status] !== undefined;

  // A pending save still runs after the screen closes, so the last edit is kept.
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = (text: string) => {
    timer.current = undefined;
    setDraft((current) => ({ ...current, synced: text }));
    return act(environmentId, item.id, { type: "editDraft", text });
  };
  const flush = () => {
    clearTimeout(timer.current);
    return timer.current === undefined ? Promise.resolve(null) : save(draft.text);
  };

  const send = async () => {
    if (!sendable || busy || draft.text.trim() === "") return;
    setBusy(true);
    const saved = await flush();
    if (saved === null || AsyncResult.isSuccess(saved)) {
      await act(environmentId, item.id, { type: "send" });
    }
    setBusy(false);
  };

  const redraft = async (instruction: string) => {
    setBusy(true);
    await flush();
    await act(environmentId, item.id, { type: "redraft", instruction });
    setBusy(false);
  };

  return (
    <View className="gap-2">
      <Text className="px-1 text-xs font-t3-medium text-foreground-muted">
        {item.draft ? gt`Draft · v${{ revision: item.draft.revision }}` : gt`Draft`}
      </Text>
      <TextInput
        multiline
        accessibilityLabel={gt`Draft`}
        value={draft.text}
        editable={!props.readOnly && !busy}
        placeholder={gt`Write a reply…`}
        className="min-h-32"
        textAlignVertical="top"
        onChangeText={(text) => {
          setDraft((current) => ({ ...current, text }));
          clearTimeout(timer.current);
          timer.current = setTimeout(() => void save(text), SAVE_DELAY_MS);
        }}
        onBlur={() => void flush()}
      />
      {item.draft && item.draft.provenance.length > 0 ? (
        <Text className="px-1 text-2xs text-foreground-muted" numberOfLines={2}>
          {gt`Used: ${{ sources: item.draft.provenance.map((used) => used.title).join(", ") }}`}
        </Text>
      ) : null}
      {sendable && !props.readOnly ? (
        <>
          <View className="flex-row flex-wrap gap-2">
            <Button
              label={gt({ context: "verb, post the reply" })`Send`}
              tone="primary"
              icon="arrow.up"
              loading={busy}
              disabled={busy || draft.text.trim() === ""}
              onPress={() => void send()}
            />
            <Button
              label={gt({ context: "verb, write the draft again with an instruction" })`Redraft…`}
              disabled={busy}
              onPress={() =>
                Dialog.prompt({
                  title: gt`How to redraft`,
                  placeholder: gt`Shorter, decline politely, ask for the doc…`,
                  initialValue: "",
                  confirmText: gt({ context: "verb" })`Redraft`,
                  onConfirm: (instruction) => void redraft(instruction),
                })
              }
            />
          </View>
          {source === "email" ? (
            <Text className="px-1 text-xs text-foreground-muted">
              <T>Sends in the thread from your Gmail. Email can't be unsent, so there's no undo.</T>
            </Text>
          ) : null}
        </>
      ) : null}
    </View>
  );
}
