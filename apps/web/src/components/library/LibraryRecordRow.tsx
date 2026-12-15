import {
  type EnvironmentId,
  type LibraryAction,
  LibraryMemoryId,
  type LibraryRecord,
} from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { BookOpenIcon, ExternalLinkIcon, LightbulbIcon, MoreHorizontalIcon } from "lucide-react";
import { useState } from "react";

import { requestConfirmDialog } from "~/confirmDialog";
import { useNowMinute } from "~/hooks/useNowMinute";
import { libraryEnvironment } from "~/state/library";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { cn } from "~/lib/utils";
import { useOpenItem } from "../item/useOpenItem";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "../ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { Textarea } from "../ui/textarea";

/** What a row shows: a full record, or a search hit with the line that matched. */
export type LibraryRowRecord = Pick<
  LibraryRecord,
  "id" | "type" | "kind" | "title" | "text" | "collection" | "link"
> &
  Partial<Pick<LibraryRecord, "useCount" | "lastUsedAt" | "chunks">> & {
    readonly line?: string;
    readonly stale?: boolean;
  };

/** Memory kinds and the sources a reference came from, as labels. */
export function useLibraryKindLabels(): Record<LibraryRecord["kind"], string> {
  const gt = useGT();
  return {
    person: gt({ context: "kind of memory" })`Person`,
    project: gt({ context: "kind of memory" })`Project`,
    preference: gt({ context: "kind of memory" })`Preference`,
    style: gt({ context: "kind of memory: how the user writes" })`Style`,
    decision: gt({ context: "kind of memory" })`Decision`,
    fact: gt({ context: "kind of memory" })`Fact`,
    file: gt({ context: "a library reference saved from a file" })`File`,
    url: gt({ context: "a library reference saved from a web page" })`Web page`,
    slack: gt({ context: "a library reference saved from Slack" })`Slack`,
    email: gt({ context: "a library reference saved from email" })`Email`,
  };
}

function WhereUsed(props: { environmentId: EnvironmentId; id: string }) {
  const { environmentId } = props;
  const openItem = useOpenItem();
  const used = useEnvironmentQuery(
    libraryEnvironment.usedBy({ environmentId, input: { id: props.id } }),
  );
  const items = used.data?.items ?? [];
  if (used.isPending && used.data === null) return null;
  if (items.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        <T>No draft has used this yet.</T>
      </p>
    );
  }
  return (
    <ul className="flex max-w-80 flex-col gap-1 text-sm">
      {items.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            className="w-full truncate rounded px-1.5 py-1 text-left hover:bg-accent"
            onClick={() => openItem({ environmentId, id: item.id, title: item.title })}
          >
            {item.title}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** One memory or reference, with its use, its source, and what can be done to it. */
export function LibraryRecordRow(props: {
  environmentId: EnvironmentId;
  record: LibraryRowRecord;
  collections: ReadonlyArray<string>;
  highlighted?: boolean;
  canEdit: boolean;
  children?: React.ReactNode;
}) {
  const { environmentId, record } = props;
  const gt = useGT();
  const resolve = useMessages();
  const kindLabels = useLibraryKindLabels();
  const now = useNowMinute();
  const act = useAtomCommand(libraryEnvironment.act);
  const [editing, setEditing] = useState<string | null>(null);
  const run = (action: LibraryAction) => act({ environmentId, input: { action } });
  const remove = async () => {
    const confirmed =
      (await requestConfirmDialog(
        gt`Delete "${{ title: record.title }}" from the library? This can't be undone.`,
      )) ?? true;
    if (confirmed) void run({ type: "delete", ids: [record.id] });
  };
  const moveTargets = props.collections.filter((name) => name !== record.collection);

  return (
    <li
      className={cn(
        "flex flex-col gap-1.5 rounded-lg border bg-card/40 px-3 py-2.5",
        props.highlighted && "border-primary/60",
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        {record.type === "reference" ? (
          <BookOpenIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        ) : (
          <LightbulbIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        )}
        <span className="min-w-0 truncate text-sm font-medium">{record.title}</span>
        <Badge variant="outline">{kindLabels[record.kind]}</Badge>
        {record.collection === null ? null : <Badge variant="secondary">{record.collection}</Badge>}
        {record.stale ? (
          <Badge variant="warning">
            <T context="a saved source changed after it was saved">Source changed</T>
          </Badge>
        ) : null}
        <span className="flex-1" />
        {props.children}
        {props.canEdit ? (
          <Menu>
            <MenuTrigger
              render={<Button size="icon-xs" variant="ghost" aria-label={gt`Entry actions`} />}
            >
              <MoreHorizontalIcon aria-hidden />
            </MenuTrigger>
            <MenuPopup align="end">
              {record.type === "memory" ? (
                <MenuItem onClick={() => setEditing(record.text)}>
                  <T context="verb, change a memory's text">Edit</T>
                </MenuItem>
              ) : null}
              {moveTargets.length > 0 ? (
                <MenuSub>
                  <MenuSubTrigger>
                    <T context="verb, move a library entry to another collection">Move to</T>
                  </MenuSubTrigger>
                  <MenuSubPopup>
                    {moveTargets.map((name) => (
                      <MenuItem
                        key={name}
                        onClick={() =>
                          void run({ type: "move", ids: [record.id], collection: name })
                        }
                      >
                        {name}
                      </MenuItem>
                    ))}
                  </MenuSubPopup>
                </MenuSub>
              ) : null}
              <MenuSeparator />
              <MenuItem variant="destructive" onClick={() => void remove()}>
                <T context="verb, permanently remove a library entry">Delete</T>
              </MenuItem>
            </MenuPopup>
          </Menu>
        ) : null}
      </div>
      {editing === null ? (
        <p className="line-clamp-3 text-sm whitespace-pre-wrap text-muted-foreground">
          {record.text}
        </p>
      ) : (
        <form
          className="flex flex-col items-end gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            void run({
              type: "editMemory",
              id: LibraryMemoryId.make(record.id),
              text: editing,
            }).then((result) => {
              if (result._tag === "Success") setEditing(null);
            });
          }}
        >
          <Textarea
            value={editing}
            onChange={(event) => setEditing(event.target.value)}
            aria-label={gt`Memory text`}
          />
          <div className="flex gap-1.5">
            <Button type="button" size="xs" variant="ghost" onClick={() => setEditing(null)}>
              <T>Cancel</T>
            </Button>
            <Button type="submit" size="xs" disabled={editing.trim() === ""}>
              <T context="verb">Save</T>
            </Button>
          </div>
        </form>
      )}
      {record.line === undefined || record.line === record.text ? null : (
        <p className="border-l-2 pl-2 text-sm">{record.line}</p>
      )}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
        {record.useCount === undefined ? null : record.useCount === 0 ? (
          <span>
            <T context="a library entry no draft or agent has used">Never used</T>
          </span>
        ) : (
          <span>
            {record.lastUsedAt === null || record.lastUsedAt === undefined
              ? gt`Used ${{ count: record.useCount }} times`
              : gt`Used ${{ count: record.useCount }} times, last ${{ when: formatRelativeTimeLabel(record.lastUsedAt, Date.parse(now), resolve) }}`}
          </span>
        )}
        {record.chunks ? <span>{gt`${{ count: record.chunks }} passages`}</span> : null}
        <Popover>
          <PopoverTrigger render={<Button size="micro" variant="ghost" />}>
            <T context="show the Items whose drafts used this library entry">Where used</T>
          </PopoverTrigger>
          <PopoverPopup align="start">
            <WhereUsed environmentId={environmentId} id={record.id} />
          </PopoverPopup>
        </Popover>
        {record.link === null ? null : (
          <a
            href={record.link}
            target="_blank"
            rel="noreferrer"
            className="flex items-center gap-1 hover:text-foreground hover:underline"
          >
            <T context="open the source a reference was saved from">Open original</T>
            <ExternalLinkIcon aria-hidden className="size-3" />
          </a>
        )}
      </div>
    </li>
  );
}
