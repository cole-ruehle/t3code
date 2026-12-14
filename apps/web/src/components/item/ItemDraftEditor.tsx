import { type EnvironmentId, type Item, ItemId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useRef, useState } from "react";

import { useAtomCommand } from "~/state/use-atom-command";
import { workItemEnvironment } from "~/state/workItems";
import { Textarea } from "../ui/textarea";

const SAVE_DELAY_MS = 600;

/**
 * The draft as I edit it. `synced` is the text the server last had; a newer server text (another
 * client's edit) replaces mine only while I have nothing unsaved.
 */
export function ItemDraftEditor(props: {
  environmentId: EnvironmentId;
  item: Item;
  readOnly: boolean;
}) {
  const gt = useGT();
  const act = useAtomCommand(workItemEnvironment.actOnItem);
  const remote = props.item.draft?.text ?? "";
  const [draft, setDraft] = useState({ text: remote, synced: remote });
  if (remote !== draft.synced && draft.text === draft.synced) {
    setDraft({ text: remote, synced: remote });
  }

  // A pending save still runs after the tab closes, so the last edit is kept.
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const send = (text: string) => {
    timer.current = undefined;
    setDraft((current) => ({ ...current, synced: text }));
    void act({
      environmentId: props.environmentId,
      input: { id: ItemId.make(props.item.id), action: { type: "editDraft", text } },
    });
  };

  return (
    <section className="flex flex-col gap-1.5">
      <span className="text-xs text-muted-foreground">
        {props.item.kind === "invite" ? gt`Note with response` : gt`Draft`}
        {props.item.draft ? ` · v${props.item.draft.revision}` : null}
      </span>
      <Textarea
        aria-label={gt`Draft`}
        value={draft.text}
        readOnly={props.readOnly}
        placeholder={gt`Write a reply…`}
        onChange={(event) => {
          const text = event.target.value;
          setDraft((current) => ({ ...current, text }));
          clearTimeout(timer.current);
          timer.current = setTimeout(() => send(text), SAVE_DELAY_MS);
        }}
        onBlur={() => {
          if (timer.current === undefined) return;
          clearTimeout(timer.current);
          send(draft.text);
        }}
      />
    </section>
  );
}
