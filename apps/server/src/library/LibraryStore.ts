import * as NodeModule from "node:module";

import {
  type LibraryMemory,
  LibraryMemoryId,
  type LibraryMemoryKind,
  LibraryMemoryKind as LibraryMemoryKindSchema,
  type LibrarySearchFilters,
  LibraryStorageError,
} from "@t3tools/contracts";
import type * as LanceDB from "@lancedb/lancedb";
import type * as Arrow from "apache-arrow";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";

import * as ServerConfig from "../config.ts";
import * as Embedder from "./Embedder.ts";

/**
 * A memory, or one line of a reference: its gist, a decision, a key point, an answer or a raw
 * chunk. Reference lines carry the reference's id as `source` and its title as `subject`.
 */
export type LibraryEntry = Omit<LibraryMemory, "kind"> & {
  readonly kind: LibraryMemoryKind | "reference";
};

export type MemoryVector = { readonly memory: LibraryEntry; readonly vector: Float32Array };

/** One stored line, measured: what stats and chunk counts are built from. */
export type LibraryLine = {
  readonly id: string;
  readonly kind: LibraryEntry["kind"];
  readonly collection: string | null;
  readonly source: string;
  readonly bytes: number;
};

/** Memories, or each reference's gist line, which stands for the reference. */
export type ListFilter = {
  readonly kind: "memory" | "gist";
  readonly collection?: string | null;
  readonly ids?: ReadonlyArray<string>;
};

export type LibraryCounts = {
  readonly memories: number;
  readonly byKind: Record<LibraryMemoryKind, number>;
  readonly pending: number;
  readonly bytes: number;
};

/** Where memories and their vectors live; swappable without touching LibraryService. */
export class LibraryStore extends Context.Service<
  LibraryStore,
  {
    /** Inserts or replaces entries; each waits for a vector until `setVectors`. */
    readonly upsert: (
      entries: ReadonlyArray<LibraryEntry>,
    ) => Effect.Effect<void, LibraryStorageError>;
    readonly remove: (id: LibraryMemoryId) => Effect.Effect<boolean, LibraryStorageError>;
    /** Drops every line of a reference. */
    readonly removeReference: (referenceId: string) => Effect.Effect<void, LibraryStorageError>;
    /** Memories without a vector from `model`. */
    readonly pending: (
      model: string,
      limit: number,
    ) => Effect.Effect<ReadonlyArray<LibraryEntry>, LibraryStorageError>;
    /** Skips memories forgotten or rewritten since they were read. */
    readonly setVectors: (
      model: string,
      rows: ReadonlyArray<MemoryVector>,
    ) => Effect.Effect<void, LibraryStorageError>;
    readonly nearest: (
      vector: Float32Array,
      model: string,
      filters: LibrarySearchFilters,
      k: number,
    ) => Effect.Effect<ReadonlyArray<LibraryEntry>, LibraryStorageError>;
    readonly keyword: (
      query: string,
      filters: LibrarySearchFilters,
      k: number,
    ) => Effect.Effect<ReadonlyArray<LibraryEntry>, LibraryStorageError>;
    readonly counts: (model: string) => Effect.Effect<LibraryCounts, LibraryStorageError>;
    readonly census: Effect.Effect<ReadonlyArray<LibraryLine>, LibraryStorageError>;
    readonly list: (
      filter: ListFilter,
    ) => Effect.Effect<ReadonlyArray<LibraryEntry>, LibraryStorageError>;
    /** Entries matching `filter` that carry a vector from `model`. */
    readonly vectors: (
      model: string,
      filter: ListFilter,
    ) => Effect.Effect<ReadonlyArray<MemoryVector>, LibraryStorageError>;
    /** Moves memories by id, references by id, or a whole collection by name. */
    readonly setCollection: (
      target:
        | { readonly ids: ReadonlyArray<string>; readonly referenceIds: ReadonlyArray<string> }
        | { readonly collection: string },
      collection: string,
    ) => Effect.Effect<void, LibraryStorageError>;
    /** Merges small write fragments and drops old versions. */
    readonly compact: Effect.Effect<void, LibraryStorageError>;
  }
>()("t3/library/LibraryStore") {}

const TABLE = "memories";

type Row = {
  readonly id: string;
  readonly kind: string;
  readonly subject: string;
  readonly text: string;
  readonly source: string;
  readonly confidence: number;
  readonly collection: string;
  readonly people: string;
  readonly projects: string;
  readonly tags: string;
  readonly search: string;
  readonly createdAt: string;
  readonly model: string;
  readonly vector: ArrayLike<number>;
};

// Filters match names case-insensitively through a `|person:priya|` tag column; characters
// that SQL LIKE or the tag syntax treat specially are folded to spaces.
const tagName = (name: string) =>
  name
    .toLowerCase()
    .replace(/[%_|\\']/g, " ")
    .replace(/\s+/g, " ")
    .trim();
const tag = (type: "person" | "project", name: string) => `|${type}:${tagName(name)}|`;
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

const toRow = (memory: LibraryEntry, model: string, vector: ArrayLike<number>): Row => {
  const people = memory.kind === "person" ? [memory.subject, ...memory.people] : memory.people;
  const projects =
    memory.kind === "project" ? [memory.subject, ...memory.projects] : memory.projects;
  return {
    id: memory.id,
    kind: memory.kind,
    subject: memory.subject,
    text: memory.text,
    source: memory.source,
    confidence: memory.confidence,
    collection: memory.collection ?? "",
    people: JSON.stringify(memory.people),
    projects: JSON.stringify(memory.projects),
    tags: [
      ...people.map((name) => tag("person", name)),
      ...projects.map((name) => tag("project", name)),
    ].join(""),
    search: `${memory.subject}. ${memory.text}`,
    createdAt: memory.createdAt,
    model,
    vector: Array.from(vector),
  };
};

const fromRow = (row: Row): LibraryEntry => ({
  id: LibraryMemoryId.make(row.id),
  kind: row.kind as LibraryEntry["kind"],
  subject: row.subject,
  text: row.text,
  source: row.source,
  confidence: row.confidence,
  collection: row.collection === "" ? null : row.collection,
  people: JSON.parse(row.people),
  projects: JSON.parse(row.projects),
  createdAt: row.createdAt,
});

const filterSql = (filters: LibrarySearchFilters) => {
  const parts: string[] = [];
  if (filters.kind) parts.push(`kind = ${quote(filters.kind)}`);
  if (filters.collection) parts.push(`collection = ${quote(filters.collection)}`);
  if (filters.person) parts.push(`tags LIKE ${quote(`%${tag("person", filters.person)}%`)}`);
  if (filters.project) parts.push(`tags LIKE ${quote(`%${tag("project", filters.project)}%`)}`);
  const since = filters.since === undefined ? Option.none() : DateTime.make(filters.since);
  if (Option.isSome(since)) parts.push(`createdAt > ${quote(DateTime.formatIso(since.value))}`);
  return parts;
};

const inList = (column: string, values: ReadonlyArray<string>) =>
  values.length === 0 ? "false" : `${column} IN (${values.map(quote).join(", ")})`;

const listSql = (filter: ListFilter) =>
  [
    filter.kind === "memory" ? "kind != 'reference'" : "kind = 'reference' AND id LIKE '%#gist#0'",
    ...(filter.collection === undefined ? [] : [`collection = ${quote(filter.collection ?? "")}`]),
    ...(filter.ids === undefined ? [] : [inList("id", filter.ids)]),
  ].join(" AND ");

const encoder = new TextEncoder();

const make = Effect.fn("LibraryStore.make")(function* (directory: string, dimensions: number) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const require = NodeModule.createRequire(import.meta.url);

  const createTable = async (db: LanceDB.Connection, rows: ReadonlyArray<Row>) => {
    const lancedb: typeof LanceDB = require("@lancedb/lancedb");
    const arrow: typeof Arrow = require("apache-arrow");
    const text = (name: string) => new arrow.Field(name, new arrow.Utf8(), false);
    const schema = new arrow.Schema([
      ...["id", "kind", "subject", "text", "source", "collection"].map(text),
      new arrow.Field("confidence", new arrow.Float64(), false),
      ...["people", "projects", "tags", "search", "createdAt", "model"].map(text),
      new arrow.Field(
        "vector",
        new arrow.FixedSizeList(dimensions, new arrow.Field("item", new arrow.Float32(), true)),
        false,
      ),
    ]);
    const table = await db.createEmptyTable(TABLE, schema, { mode: "overwrite" });
    await table.createIndex("search", { config: lancedb.Index.fts() });
    if (rows.length > 0) await table.add([...rows]);
    return table;
  };

  // A table from a model with other dimensions is rebuilt, every memory pending again.
  const openTable = async () => {
    const lancedb: typeof LanceDB = require("@lancedb/lancedb");
    const db = await lancedb.connect(directory);
    if (!(await db.tableNames()).includes(TABLE)) return createTable(db, []);
    const table = await db.openTable(TABLE);
    const vector = (await table.schema()).fields.find((field) => field.name === "vector");
    if ((vector?.type as Arrow.FixedSizeList | undefined)?.listSize === dimensions) return table;
    const rows = (await table.query().toArray()) as Row[];
    const zero = new Float32Array(dimensions);
    return createTable(
      db,
      rows.map((row) => toRow(fromRow(row), "", zero)),
    );
  };

  // Opened on first use so a platform without LanceDB's binary only loses the library.
  let opening: Promise<LanceDB.Table> | undefined;
  const table = () => {
    opening ??= openTable();
    opening.catch(() => {
      opening = undefined;
    });
    return opening;
  };
  const use = <A>(operation: string, run: (table: LanceDB.Table) => Promise<A>) =>
    Effect.tryPromise({
      try: () => table().then(run),
      catch: (cause) => new LibraryStorageError({ operation, cause }),
    });

  const zero = new Float32Array(dimensions);

  const upsert: LibraryStore["Service"]["upsert"] = (entries) =>
    entries.length === 0
      ? Effect.void
      : use("write to", (t) =>
          t
            .mergeInsert("id")
            .whenMatchedUpdateAll()
            .whenNotMatchedInsertAll()
            .execute(entries.map((entry) => toRow(entry, "", zero))),
        ).pipe(Effect.asVoid, Effect.withSpan("LibraryStore.upsert"));

  const removeReference: LibraryStore["Service"]["removeReference"] = (referenceId) =>
    use("delete from", (t) =>
      t.delete(`kind = 'reference' AND source = ${quote(referenceId)}`),
    ).pipe(Effect.asVoid, Effect.withSpan("LibraryStore.removeReference"));

  const remove: LibraryStore["Service"]["remove"] = (id) =>
    use("delete from", async (t) => {
      const filter = `id = ${quote(id)}`;
      if ((await t.countRows(filter)) === 0) return false;
      await t.delete(filter);
      return true;
    }).pipe(Effect.withSpan("LibraryStore.remove"));

  const pending: LibraryStore["Service"]["pending"] = (model, limit) =>
    use("read", async (t) => {
      const rows = await t
        .query()
        .where(`model != ${quote(model)}`)
        .limit(limit)
        .toArray();
      return (rows as Row[]).map(fromRow);
    }).pipe(Effect.withSpan("LibraryStore.pending"));

  const setVectors: LibraryStore["Service"]["setVectors"] = (model, rows) =>
    rows.length === 0
      ? Effect.void
      : use("write to", (t) =>
          t
            .mergeInsert("id")
            .whenMatchedUpdateAll({
              where: "target.text = source.text AND target.subject = source.subject",
            })
            .execute(rows.map(({ memory, vector }) => toRow(memory, model, vector))),
        ).pipe(Effect.asVoid, Effect.withSpan("LibraryStore.setVectors"));

  const nearest: LibraryStore["Service"]["nearest"] = (vector, model, filters, k) =>
    use("search", async (t) => {
      const rows = await t
        .vectorSearch(Array.from(vector))
        .distanceType("cosine")
        .where([`model = ${quote(model)}`, ...filterSql(filters)].join(" AND "))
        .limit(k)
        .toArray();
      return (rows as Row[]).map(fromRow);
    }).pipe(Effect.withSpan("LibraryStore.nearest"));

  const keyword: LibraryStore["Service"]["keyword"] = (query, filters, k) =>
    use("search", async (t) => {
      let search = t.search(query, "fts").limit(k);
      const filter = filterSql(filters);
      if (filter.length > 0) search = search.where(filter.join(" AND "));
      return ((await search.toArray()) as Row[]).map(fromRow);
    }).pipe(Effect.withSpan("LibraryStore.keyword"));

  const directoryBytes = Effect.gen(function* () {
    if (!(yield* fs.exists(directory))) return 0;
    let bytes = 0;
    for (const entry of yield* fs.readDirectory(directory, { recursive: true })) {
      // LanceDB replaces version files while it writes, so one can vanish mid-walk.
      const info = yield* fs.stat(path.join(directory, entry)).pipe(Effect.option);
      if (info._tag === "Some" && info.value.type === "File") bytes += Number(info.value.size);
    }
    return bytes;
  }).pipe(Effect.mapError((cause) => new LibraryStorageError({ operation: "measure", cause })));

  const counts: LibraryStore["Service"]["counts"] = (model) =>
    Effect.all([
      use("count", async (t) => {
        const byKind = Object.fromEntries(
          await Promise.all(
            LibraryMemoryKindSchema.literals.map(
              async (kind) => [kind, await t.countRows(`kind = ${quote(kind)}`)] as const,
            ),
          ),
        ) as Record<LibraryMemoryKind, number>;
        return {
          memories: await t.countRows("kind != 'reference'"),
          byKind,
          pending: await t.countRows(`model != ${quote(model)}`),
        };
      }),
      directoryBytes,
    ]).pipe(
      Effect.map(([rowCounts, bytes]) => ({ ...rowCounts, bytes })),
      Effect.withSpan("LibraryStore.counts"),
    );

  const census: LibraryStore["Service"]["census"] = use("read", async (t) => {
    const rows = (await t
      .query()
      .select(["id", "kind", "collection", "source", "text", "subject"])
      .toArray()) as Row[];
    return rows.map((row) => ({
      id: row.id,
      kind: row.kind as LibraryEntry["kind"],
      collection: row.collection === "" ? null : row.collection,
      source: row.source,
      bytes: encoder.encode(row.text).length + encoder.encode(row.subject).length,
    }));
  }).pipe(Effect.withSpan("LibraryStore.census"));

  const list: LibraryStore["Service"]["list"] = (filter) =>
    use("read", async (t) => {
      const rows = await t.query().where(listSql(filter)).toArray();
      return (rows as Row[]).map(fromRow);
    }).pipe(Effect.withSpan("LibraryStore.list"));

  const vectors: LibraryStore["Service"]["vectors"] = (model, filter) =>
    use("read", async (t) => {
      const rows = await t
        .query()
        .where(`${listSql(filter)} AND model = ${quote(model)}`)
        .toArray();
      return (rows as Row[]).map((row) => ({
        memory: fromRow(row),
        vector: Float32Array.from(row.vector as unknown as Iterable<number>),
      }));
    }).pipe(Effect.withSpan("LibraryStore.vectors"));

  const setCollection: LibraryStore["Service"]["setCollection"] = (target, collection) =>
    use("write to", (t) =>
      t.update({
        where:
          "collection" in target
            ? `collection = ${quote(target.collection)}`
            : `${inList("id", target.ids)} OR (kind = 'reference' AND ${inList("source", target.referenceIds)})`,
        values: { collection },
      }),
    ).pipe(Effect.asVoid, Effect.withSpan("LibraryStore.setCollection"));

  const compact: LibraryStore["Service"]["compact"] = DateTime.now.pipe(
    Effect.flatMap((now) =>
      use("compact", (t) => t.optimize({ cleanupOlderThan: DateTime.toDateUtc(now) })),
    ),
    Effect.asVoid,
    Effect.withSpan("LibraryStore.compact"),
  );

  return LibraryStore.of({
    upsert,
    remove,
    removeReference,
    pending,
    setVectors,
    nearest,
    keyword,
    counts,
    census,
    list,
    vectors,
    setCollection,
    compact,
  });
});

export const layerAt = (directory: string) =>
  Layer.effect(
    LibraryStore,
    Effect.flatMap(Embedder.Embedder, ({ model }) => make(directory, model.dimensions)),
  );

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    return layerAt(path.join(stateDir, "library", "lancedb"));
  }),
);
