import type { EnvironmentId, LibraryCollectionStats, LibraryStats } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { PencilIcon, UploadIcon } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { getFormattingLocale } from "~/i18n/runtime";
import { formatBytes } from "~/lib/formatBytes";
import { cn } from "~/lib/utils";
import { libraryEnvironment } from "~/state/library";
import { useEnvironmentQuery } from "~/state/query";
import { useAtomCommand } from "~/state/use-atom-command";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { CollectionDropZone, useAddLibraryFiles } from "./CollectionDropZone";
import { LibraryRecordRow } from "./LibraryRecordRow";

export const formatTokens = (tokens: number) =>
  new Intl.NumberFormat(getFormattingLocale(), { notation: "compact" }).format(tokens);

function CollectionRow(props: {
  environmentId: EnvironmentId;
  collection: LibraryCollectionStats;
  share: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const gt = useGT();
  const { collection } = props;
  const name = collection.name ?? gt`No collection`;
  const row = (
    <button
      type="button"
      onClick={props.onSelect}
      aria-pressed={props.selected}
      className={cn(
        "grid w-full grid-cols-[minmax(0,10rem)_1fr_auto] items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent",
        props.selected && "bg-accent",
      )}
    >
      <span className="truncate">{name}</span>
      <span className="h-1.5 overflow-hidden rounded-full bg-muted">
        <span
          className="block h-full rounded-full bg-primary/70"
          style={{ width: `${Math.max(props.share * 100, collection.tokens > 0 ? 2 : 0)}%` }}
        />
      </span>
      <span className="text-xs text-muted-foreground tabular-nums">
        {gt`${{ references: collection.references }} refs · ${{ chunks: collection.chunks }} passages · ${{ memories: collection.memories }} memories · ${{ size: formatBytes(collection.bytes) }} · ${{ tokens: formatTokens(collection.tokens) }} tokens`}
      </span>
    </button>
  );
  // Memories without a collection have nowhere for files to go.
  return collection.name === null ? (
    row
  ) : (
    <CollectionDropZone
      environmentId={props.environmentId}
      collection={collection.name}
      className="rounded-md"
    >
      {row}
    </CollectionDropZone>
  );
}

/** Totals by collection, and the entries of the one selected; drop files on a collection to add them. */
export function LibraryStoredTab(props: {
  environmentId: EnvironmentId;
  stats: LibraryStats | null;
  canEdit: boolean;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const act = useAtomCommand(libraryEnvironment.act);
  const addFiles = useAddLibraryFiles(environmentId);
  const fileInput = useRef<HTMLInputElement>(null);
  const collections = props.stats?.collections ?? [];
  const names = collections.flatMap((collection) =>
    collection.name === null ? [] : [collection.name],
  );
  const [selected, setSelected] = useState<string | null | undefined>(undefined);
  const current = selected === undefined ? (collections[0]?.name ?? null) : selected;
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const maxTokens = Math.max(1, ...collections.map((collection) => collection.tokens));
  const entries = useEnvironmentQuery(
    props.stats === null
      ? null
      : libraryEnvironment.browse({ environmentId, input: { collection: current } }),
  );

  const create = (event: FormEvent) => {
    event.preventDefault();
    const name = newName.trim();
    if (name === "") return;
    void act({ environmentId, input: { action: { type: "createCollection", name } } }).then(
      (result) => {
        if (result._tag !== "Success") return;
        setNewName("");
        setSelected(name);
      },
    );
  };

  const rename = (event: FormEvent) => {
    event.preventDefault();
    const to = renaming?.trim() ?? "";
    if (current === null || to === "" || to === current) return setRenaming(null);
    void act({
      environmentId,
      input: { action: { type: "renameCollection", from: current, to } },
    }).then((result) => {
      if (result._tag !== "Success") return;
      setRenaming(null);
      setSelected(to);
    });
  };

  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col gap-1 rounded-lg border bg-card/40 p-2">
        {collections.map((collection) => (
          <CollectionRow
            key={collection.name ?? ""}
            environmentId={environmentId}
            collection={collection}
            share={collection.tokens / maxTokens}
            selected={collection.name === current}
            onSelect={() => setSelected(collection.name)}
          />
        ))}
        {props.canEdit ? (
          <form onSubmit={create} className="flex gap-2 px-2 pt-1">
            <Input
              size="sm"
              value={newName}
              onChange={(event) => setNewName(event.target.value)}
              placeholder={gt`New collection`}
              aria-label={gt`New collection name`}
            />
            <Button type="submit" size="sm" variant="outline" disabled={newName.trim() === ""}>
              <T context="verb, make a new library collection">Create</T>
            </Button>
          </form>
        ) : null}
      </section>

      <div className="flex flex-wrap items-center gap-2">
        {renaming === null ? (
          <h2 className="text-sm font-medium">{current ?? gt`No collection`}</h2>
        ) : (
          <form onSubmit={rename} className="flex gap-2">
            <Input
              size="sm"
              autoFocus
              value={renaming}
              onChange={(event) => setRenaming(event.target.value)}
              aria-label={gt`Collection name`}
            />
            <Button type="submit" size="sm">
              <T context="verb">Rename</T>
            </Button>
          </form>
        )}
        {current !== null && props.canEdit && renaming === null ? (
          <>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Rename collection`}
              onClick={() => setRenaming(current)}
            >
              <PencilIcon aria-hidden />
            </Button>
            <span className="flex-1" />
            <Button size="sm" variant="outline" onClick={() => fileInput.current?.click()}>
              <UploadIcon aria-hidden />
              <T context="verb, add Markdown or text files to a library collection">Add files</T>
            </Button>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept=".md,.markdown,.txt"
              className="hidden"
              onChange={(event) => {
                const files = [...(event.target.files ?? [])];
                event.target.value = "";
                void addFiles(files, current);
              }}
            />
          </>
        ) : null}
      </div>
      {current !== null ? (
        <p className="text-xs text-muted-foreground">
          <T>Drop .md or .txt files, or a folder of them, on a collection to add them.</T>
        </p>
      ) : null}
      {entries.data !== null && entries.data.records.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>This collection is empty.</T>
        </p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {(entries.data?.records ?? []).map((record) => (
          <LibraryRecordRow
            key={record.id}
            environmentId={environmentId}
            record={record}
            collections={names}
            canEdit={props.canEdit}
          />
        ))}
      </ul>
    </div>
  );
}
