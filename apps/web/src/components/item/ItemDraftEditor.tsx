import { type EnvironmentId, type Item, ItemId, ITEM_TRANSITIONS } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { T, useGT } from "gt-react";
import { Fragment, useRef, useState, type FormEvent, type ReactNode } from "react";

import { useAtomCommand } from "~/state/use-atom-command";
import { workItemEnvironment } from "~/state/workItems";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Kbd } from "../ui/kbd";
import { Textarea } from "../ui/textarea";
import { ProvenanceChips } from "./ProvenanceChips";

const SAVE_DELAY_MS = 600;
const SEND_SHORTCUT = /Mac|iPhone|iPad/.test(navigator.platform) ? "⌘↵" : "Ctrl+↵";
const MRKDWN = /(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|`[^`\n]+`)/;

// Split keeps the markers at odd positions; each part's start offset is its stable key.
const splitMrkdwn = (text: string) => {
  const parts: Array<{ readonly key: number; readonly text: string; readonly marked: boolean }> =
    [];
  let offset = 0;
  for (const [index, part] of text.split(new RegExp(MRKDWN, "g")).entries()) {
    parts.push({ key: offset, text: part, marked: index % 2 === 1 });
    offset += part.length;
  }
  return parts;
};

/** Slack's *bold*, _italic_, ~strike~ and `code`, enough to see how the reply will read. */
function MrkdwnPreview({ text }: { text: string }) {
  const parts: ReactNode[] = splitMrkdwn(text).map((part) => {
    const inner = part.text.slice(1, -1);
    if (!part.marked) return <Fragment key={part.key}>{part.text}</Fragment>;
    if (part.text.startsWith("*")) return <strong key={part.key}>{inner}</strong>;
    if (part.text.startsWith("_")) return <em key={part.key}>{inner}</em>;
    if (part.text.startsWith("~")) return <s key={part.key}>{inner}</s>;
    return (
      <code key={part.key} className="rounded bg-muted px-1 font-mono text-xs">
        {inner}
      </code>
    );
  });
  return (
    <p className="rounded-md border border-dashed px-2.5 py-1.5 text-sm whitespace-pre-wrap break-words">
      {parts}
    </p>
  );
}

/**
 * The draft as I edit it, with Send and Redraft. `synced` is the text the server last had; a newer
 * server text (another client's edit, a redraft) replaces mine only while I have nothing unsaved.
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
  const [instruction, setInstruction] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (remote !== draft.synced && draft.text === draft.synced) {
    setDraft({ text: remote, synced: remote });
  }
  const id = ItemId.make(props.item.id);
  const source = props.item.externalRef?.type;
  const sendable =
    (source === "slack" || source === "email") &&
    ITEM_TRANSITIONS.send[props.item.status] !== undefined;

  // A pending save still runs after the tab closes, so the last edit is kept.
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const save = (text: string) => {
    timer.current = undefined;
    setDraft((current) => ({ ...current, synced: text }));
    return act({
      environmentId: props.environmentId,
      input: { id, action: { type: "editDraft", text } },
    });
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
      await act({ environmentId: props.environmentId, input: { id, action: { type: "send" } } });
    }
    setBusy(false);
  };

  const redraft = async (event: FormEvent) => {
    event.preventDefault();
    if (instruction === null) return;
    setBusy(true);
    await flush();
    const result = await act({
      environmentId: props.environmentId,
      input: { id, action: { type: "redraft", instruction } },
    });
    if (AsyncResult.isSuccess(result)) setInstruction(null);
    setBusy(false);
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
        readOnly={props.readOnly || busy}
        placeholder={gt`Write a reply…`}
        onChange={(event) => {
          const text = event.target.value;
          setDraft((current) => ({ ...current, text }));
          clearTimeout(timer.current);
          timer.current = setTimeout(() => void save(text), SAVE_DELAY_MS);
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void send();
          }
        }}
        onBlur={() => void flush()}
      />
      {source === "slack" && MRKDWN.test(draft.text) ? <MrkdwnPreview text={draft.text} /> : null}
      <ProvenanceChips used={props.item.draft?.provenance ?? []} />
      {sendable && !props.readOnly ? (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              disabled={busy || draft.text.trim() === ""}
              onClick={() => void send()}
            >
              <T context="verb, post the reply in Slack">Send</T>
              <Kbd>{SEND_SHORTCUT}</Kbd>
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() => setInstruction(instruction === null ? "" : null)}
            >
              <T context="verb, write the draft again with an instruction">Redraft…</T>
            </Button>
          </div>
          {source === "email" ? (
            <p className="text-xs text-muted-foreground">
              <T>Sends in the thread from your Gmail. Email can't be unsent, so there's no undo.</T>
            </p>
          ) : null}
          {instruction === null ? null : (
            <form onSubmit={(event) => void redraft(event)} className="flex gap-1.5">
              <Input
                autoFocus
                value={instruction}
                onChange={(event) => setInstruction(event.target.value)}
                placeholder={gt`Shorter, decline politely, ask for the doc…`}
                aria-label={gt`How to redraft`}
                disabled={busy}
              />
              <Button type="submit" size="sm" variant="outline" disabled={busy}>
                <T context="verb">Redraft</T>
              </Button>
            </form>
          )}
        </div>
      ) : null}
    </section>
  );
}
