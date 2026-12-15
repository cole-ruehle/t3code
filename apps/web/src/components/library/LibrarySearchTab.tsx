import {
  type EnvironmentId,
  LibraryMemoryKind,
  type LibrarySearchFilters,
  type LibrarySearchHit,
} from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { libraryEnvironment } from "~/state/library";
import { useEnvironmentQuery } from "~/state/query";
import { Badge } from "../ui/badge";
import { Input } from "../ui/input";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { LibraryRecordRow, type LibraryRowRecord, useLibraryKindLabels } from "./LibraryRecordRow";

const ALL = "all";

const rowOf = (hit: LibrarySearchHit): LibraryRowRecord =>
  hit.type === "memory"
    ? {
        id: hit.memory.id,
        type: "memory",
        kind: hit.memory.kind,
        title: hit.memory.subject,
        text: hit.memory.text,
        collection: hit.memory.collection,
        link: null,
      }
    : {
        id: hit.reference.id,
        type: "reference",
        kind: hit.reference.sourceKind,
        title: hit.reference.title,
        text: hit.reference.gist,
        collection: hit.reference.collection,
        link: hit.reference.sourceUri,
        line: hit.reference.line,
        stale: hit.reference.updatedSinceSaved,
      };

/** Hybrid search, the same one agents run, with the kind and collection filters. */
export function LibrarySearchTab(props: {
  environmentId: EnvironmentId;
  collections: ReadonlyArray<string>;
  initialQuery: string;
  highlightId: string | null;
  canEdit: boolean;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const kindLabels = useLibraryKindLabels();
  const matchedLabels: Record<LibrarySearchHit["matchedBy"], string> = {
    meaning: gt({ context: "a search hit matched by meaning" })`Meaning`,
    keyword: gt({ context: "a search hit matched by keyword" })`Keyword`,
    both: gt({ context: "a search hit matched by meaning and keyword" })`Meaning + keyword`,
  };
  const [draft, setDraft] = useState(props.initialQuery);
  const [query, setQuery] = useState(props.initialQuery);
  const [kind, setKind] = useState<string>(ALL);
  const [collection, setCollection] = useState<string>(ALL);
  const filters: LibrarySearchFilters = {
    ...(kind === ALL ? {} : { kind: kind as LibraryMemoryKind | "reference" }),
    ...(collection === ALL ? {} : { collection }),
  };
  const result = useEnvironmentQuery(
    query.trim() === ""
      ? null
      : libraryEnvironment.search({
          environmentId,
          input: { query: query.trim(), filters, k: 20 },
        }),
  );
  const hits = result.data?.hits ?? [];

  return (
    <div className="flex flex-col gap-3">
      <form
        className="flex flex-col gap-2 sm:flex-row"
        onSubmit={(event) => {
          event.preventDefault();
          setQuery(draft);
        }}
      >
        <div className="flex-1">
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => setQuery(draft)}
            placeholder={gt`Ask a question or name a topic`}
            aria-label={gt`Search library`}
          />
        </div>
        <Select value={kind} onValueChange={(value) => setKind(value ?? ALL)}>
          <SelectTrigger size="sm" className="sm:w-36" aria-label={gt`Kind`}>
            <SelectValue>
              {kind === ALL
                ? gt({ context: "every kind of library entry" })`All kinds`
                : kind === "reference"
                  ? gt({ context: "saved docs and threads in the library" })`References`
                  : kindLabels[kind as LibraryMemoryKind]}
            </SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            <SelectItem hideIndicator value={ALL}>
              <T context="every kind of library entry">All kinds</T>
            </SelectItem>
            <SelectItem hideIndicator value="reference">
              <T context="saved docs and threads in the library">References</T>
            </SelectItem>
            {LibraryMemoryKind.literals.map((value) => (
              <SelectItem key={value} hideIndicator value={value}>
                {kindLabels[value]}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
        <Select value={collection} onValueChange={(value) => setCollection(value ?? ALL)}>
          <SelectTrigger size="sm" className="sm:w-40" aria-label={gt`Collection`}>
            <SelectValue>{collection === ALL ? gt`All collections` : collection}</SelectValue>
          </SelectTrigger>
          <SelectPopup alignItemWithTrigger={false}>
            <SelectItem hideIndicator value={ALL}>
              <T>All collections</T>
            </SelectItem>
            {props.collections.map((name) => (
              <SelectItem key={name} hideIndicator value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </form>
      {result.data !== null && !result.data.semantic ? (
        <p className="text-xs text-muted-foreground">
          <T>The embedding model isn't ready, so these match keywords only.</T>
        </p>
      ) : null}
      {result.error ? <p className="text-sm text-destructive-foreground">{result.error}</p> : null}
      {query.trim() !== "" && result.data !== null && hits.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <T>Nothing in the library matches.</T>
        </p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {hits.map((hit) => {
          const record = rowOf(hit);
          return (
            <LibraryRecordRow
              key={record.id}
              environmentId={environmentId}
              record={record}
              collections={props.collections}
              highlighted={record.id === props.highlightId}
              canEdit={props.canEdit}
            >
              <Badge variant="info">{matchedLabels[hit.matchedBy]}</Badge>
            </LibraryRecordRow>
          );
        })}
      </ul>
    </div>
  );
}
