import {
  type LibraryBrowseResult,
  type LibraryCollectionStats,
  type LibraryHealth,
  LibraryMemory,
  LibraryMemoryId,
  type LibraryMemoryKind,
  LibraryMemoryNotFoundError,
  type LibraryMerge,
  LibraryMergeNotFoundError,
  type LibraryRecord,
  type LibraryReference,
  type LibraryReferenceField,
  LibraryReferenceId,
  type LibrarySearchHit,
  type LibrarySearchInput,
  type LibrarySearchResult,
  LibrarySecretError,
  type LibraryStats,
  LibraryStorageError,
  type LibraryWriteMemoryInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as HandledDatabase from "../handled/HandledDatabase.ts";
import { captureFile } from "./capture/file.ts";
import * as Embedder from "./Embedder.ts";
import * as LibraryStore from "./LibraryStore.ts";
import * as ReferenceIndex from "./ReferenceIndex.ts";
import { findSecret, redactSecrets } from "./secretGuard.ts";

export class LibraryService extends Context.Service<
  LibraryService,
  {
    /** Stores the memory at once; its vector follows from the background embedder. */
    readonly writeMemory: (
      input: LibraryWriteMemoryInput,
    ) => Effect.Effect<LibraryMemory, LibrarySecretError | LibraryStorageError>;
    readonly forget: (
      id: LibraryMemoryId,
    ) => Effect.Effect<void, LibraryMemoryNotFoundError | LibraryStorageError>;
    readonly editMemory: (
      id: LibraryMemoryId,
      text: string,
    ) => Effect.Effect<
      LibraryMemory,
      LibraryMemoryNotFoundError | LibrarySecretError | LibraryStorageError
    >;
    /** Deletes memories and references for good, with a reference's copy; ignores unknown ids. */
    readonly remove: (ids: ReadonlyArray<string>) => Effect.Effect<void, LibraryStorageError>;
    readonly createCollection: (name: string) => Effect.Effect<void, LibraryStorageError>;
    readonly renameCollection: (
      from: string,
      to: string,
    ) => Effect.Effect<void, LibraryStorageError>;
    readonly move: (
      ids: ReadonlyArray<string>,
      collection: string,
    ) => Effect.Effect<void, LibraryStorageError>;
    /** The memories and references in one collection; null is memories without one. */
    readonly browse: (
      collection: string | null,
    ) => Effect.Effect<LibraryBrowseResult, LibraryStorageError>;
    readonly health: Effect.Effect<LibraryHealth, LibraryStorageError>;
    /** Keeps the most used, then newest, memory; the others stay restorable for 30 days. */
    readonly merge: (
      ids: ReadonlyArray<LibraryMemoryId>,
    ) => Effect.Effect<LibraryMerge, LibraryMemoryNotFoundError | LibraryStorageError>;
    readonly undoMerge: (
      id: string,
    ) => Effect.Effect<void, LibraryMergeNotFoundError | LibraryStorageError>;
    /** Counts a use of each memory or reference: in a draft's provenance or an agent's search. */
    readonly markUsed: (ids: ReadonlyArray<string>) => Effect.Effect<void, LibraryStorageError>;
    /**
     * Replaces a reference's lines: its gist, each decision, key point and answer, and the raw
     * chunks, all pointing back to it. Vectors follow from the background embedder.
     */
    readonly indexReference: (
      reference: LibraryReference,
      chunks: ReadonlyArray<string>,
    ) => Effect.Effect<void, LibraryStorageError>;
    /**
     * Meaning and keyword matches fused by rank; keywords alone while the model is missing. A
     * reference's best-matching line comes back as its card.
     */
    readonly search: (
      input: LibrarySearchInput,
    ) => Effect.Effect<LibrarySearchResult, LibraryStorageError>;
    readonly stats: Effect.Effect<LibraryStats, LibraryStorageError>;
    /** Embeds every memory still waiting for the current model, unless the model is unavailable. */
    readonly drain: Effect.Effect<void, LibraryStorageError>;
  }
>()("t3/library/LibraryService") {}

const BATCH = 16;
const DEFAULT_K = 8;
const DEFAULT_CONFIDENCE = 0.8;
const RRF_K = 60;
const COMPACT_AFTER = 200;
const TOKEN_BYTES = 4;
const UNUSED_DAYS = 90;
const LOW_CONFIDENCE = 0.5;
const DUPLICATE_SIMILARITY = 0.92;
const UNDO_DAYS = 30;
const HEALTH_LIMIT = 50;
// Pairwise similarity is quadratic, so each collection compares only its newest entries.
const DUPLICATE_SCAN_LIMIT = 1000;

type Usage = { readonly useCount: number; readonly lastUsedAt: string | null };
const NOT_USED: Usage = { useCount: 0, lastUsedAt: null };

const MergeOriginals = Schema.fromJsonString(Schema.Array(LibraryMemory));

const cosine = (a: Float32Array, b: Float32Array) => {
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let index = 0; index < a.length; index++) {
    dot += a[index]! * b[index]!;
    normA += a[index]! * a[index]!;
    normB += b[index]! * b[index]!;
  }
  return dot / (Math.sqrt(normA * normB) || 1);
};

const asMemory = (entry: LibraryStore.LibraryEntry): LibraryMemory => ({
  ...entry,
  kind: entry.kind as LibraryMemoryKind,
});

const embeddingText = (memory: LibraryStore.LibraryEntry) => `${memory.subject}: ${memory.text}`;

type Fused = {
  readonly entry: LibraryStore.LibraryEntry;
  readonly score: number;
  readonly matchedBy: LibrarySearchHit["matchedBy"];
};

// Reciprocal-rank fusion: each list adds 1/(60 + rank), so agreement beats one strong list.
// Confidence scales the result, ranking doubtful memories last.
const fuse = (
  byMeaning: ReadonlyArray<LibraryStore.LibraryEntry>,
  byKeyword: ReadonlyArray<LibraryStore.LibraryEntry>,
): Fused[] => {
  const hits = new Map<
    string,
    { memory: LibraryStore.LibraryEntry; rrf: number; meaning: boolean; keyword: boolean }
  >();
  const add = (list: ReadonlyArray<LibraryStore.LibraryEntry>, from: "meaning" | "keyword") =>
    list.forEach((memory, rank) => {
      const hit = hits.get(memory.id) ?? { memory, rrf: 0, meaning: false, keyword: false };
      hit.rrf += 1 / (RRF_K + rank + 1);
      hit[from] = true;
      hits.set(memory.id, hit);
    });
  add(byMeaning, "meaning");
  add(byKeyword, "keyword");
  return [...hits.values()]
    .map(({ memory, rrf, meaning, keyword }) => ({
      entry: memory,
      score: rrf * (0.5 + memory.confidence / 2),
      matchedBy:
        meaning && keyword
          ? ("both" as const)
          : meaning
            ? ("meaning" as const)
            : ("keyword" as const),
    }))
    .sort((a, b) => b.score - a.score);
};

/** Reference line ids read `<reference id>#<field>#<n>`. */
const lineId = (referenceId: string, field: LibraryReferenceField, n: number) =>
  LibraryMemoryId.make(`${referenceId}#${field}#${n}`);
const fieldOf = (entry: LibraryStore.LibraryEntry) =>
  entry.id.split("#")[1] as LibraryReferenceField;

const memoryRecord = (entry: LibraryStore.LibraryEntry, usage: Usage): LibraryRecord => ({
  id: entry.id,
  type: "memory",
  kind: entry.kind as LibraryMemoryKind,
  title: entry.subject,
  text: entry.text,
  collection: entry.collection,
  confidence: entry.confidence,
  link: null,
  chunks: 0,
  ...usage,
  createdAt: entry.createdAt,
});

const referenceRecord = (
  reference: ReferenceIndex.StoredReference,
  chunks: number,
  usage: Usage,
): LibraryRecord => ({
  id: reference.id,
  type: "reference",
  kind: reference.sourceKind,
  title: reference.title,
  text: reference.meaning.gist,
  collection: reference.collection,
  confidence: 1,
  link: reference.sourceUri,
  chunks,
  ...usage,
  createdAt: reference.createdAt,
});

const chunkCounts = (lines: ReadonlyArray<LibraryStore.LibraryLine>) => {
  const counts = new Map<string, number>();
  for (const line of lines) {
    if (line.id.includes("#chunk#")) counts.set(line.source, (counts.get(line.source) ?? 0) + 1);
  }
  return counts;
};

const collectionStats = (
  lines: ReadonlyArray<LibraryStore.LibraryLine>,
  names: ReadonlyArray<string>,
): LibraryCollectionStats[] => {
  const buckets = new Map<
    string | null,
    { references: Set<string>; chunks: number; memories: number; bytes: number }
  >();
  const bucket = (name: string | null) => {
    const found = buckets.get(name);
    if (found !== undefined) return found;
    const created = { references: new Set<string>(), chunks: 0, memories: 0, bytes: 0 };
    buckets.set(name, created);
    return created;
  };
  for (const name of names) bucket(name);
  for (const line of lines) {
    const counts = bucket(line.collection);
    counts.bytes += line.bytes;
    if (line.kind !== "reference") counts.memories += 1;
    else {
      counts.references.add(line.source);
      if (line.id.includes("#chunk#")) counts.chunks += 1;
    }
  }
  return [...buckets]
    .map(([name, counts]) => ({
      name,
      references: counts.references.size,
      chunks: counts.chunks,
      memories: counts.memories,
      bytes: counts.bytes,
      tokens: Math.ceil(counts.bytes / TOKEN_BYTES),
    }))
    .sort((a, b) => (a.name === null ? 1 : b.name === null ? -1 : a.name.localeCompare(b.name)));
};

/** Groups entries whose vectors pass the threshold, linking pairs transitively. */
const duplicateGroups = (rows: ReadonlyArray<LibraryStore.MemoryVector>) => {
  const parent = rows.map((_, index) => index);
  const root = (index: number): number =>
    parent[index] === index ? index : (parent[index] = root(parent[index]!));
  const best = new Map<number, number>();
  for (let a = 0; a < rows.length; a++) {
    for (let b = a + 1; b < rows.length; b++) {
      const similarity = cosine(rows[a]!.vector, rows[b]!.vector);
      if (similarity <= DUPLICATE_SIMILARITY) continue;
      const [ra, rb] = [root(a), root(b)];
      parent[rb] = ra;
      best.set(ra, Math.max(best.get(ra) ?? 0, best.get(rb) ?? 0, similarity));
    }
  }
  const groups = new Map<number, LibraryStore.LibraryEntry[]>();
  rows.forEach((row, index) => {
    const group = groups.get(root(index)) ?? [];
    group.push(row.memory);
    groups.set(root(index), group);
  });
  return [...groups]
    .filter(([, entries]) => entries.length > 1)
    .map(([index, entries]) => ({ similarity: best.get(index) ?? 0, entries }));
};

const make = Effect.gen(function* () {
  const store = yield* LibraryStore.LibraryStore;
  const references = yield* ReferenceIndex.ReferenceIndex;
  const embedder = yield* Embedder.Embedder;
  const random = yield* SecureRandom.SecureRandom;
  const { sql } = yield* HandledDatabase.HandledDatabase;
  const fs = yield* FileSystem.FileSystem;
  const digest = yield* Digest.Digest;
  const fileContext = yield* Effect.context<FileSystem.FileSystem | Path.Path>();
  const encodeOriginals = Schema.encodeEffect(MergeOriginals);
  const decodeOriginals = Schema.decodeEffect(MergeOriginals);
  const lock = yield* Semaphore.make(1);
  const wake = yield* Queue.sliding<void>(1);
  const model = embedder.model.id;
  let writesSinceCompact = 0;

  // Background work, so one span covers the whole pass.
  const embedPending = Effect.fn("LibraryService.embedPending")(function* () {
    const seen = new Set<string>();
    for (;;) {
      const batch = yield* store.pending(model, BATCH);
      // A pass that only finds memories it already embedded stops instead of looping.
      if (batch.every((memory) => seen.has(memory.id))) break;
      for (const memory of batch) seen.add(memory.id);
      const vectors = yield* embedder.embed(batch.map(embeddingText), "passage");
      yield* store.setVectors(
        model,
        batch.flatMap((memory, index) => {
          const vector = vectors[index];
          return vector === undefined ? [] : [{ memory, vector }];
        }),
      );
      writesSinceCompact += batch.length;
    }
    if (writesSinceCompact >= COMPACT_AFTER) {
      writesSinceCompact = 0;
      yield* store.compact;
    }
    return true;
  });

  const tryDrain = lock.withPermits(1)(
    embedPending().pipe(
      Effect.catchTags({ EmbedderUnavailableError: () => Effect.succeed(false) }),
    ),
  );

  // While the model installs or is unavailable, try again later instead of on every write.
  yield* Effect.forever(
    Queue.take(wake).pipe(
      Effect.andThen(tryDrain),
      Effect.flatMap((embedded) =>
        embedded
          ? Effect.void
          : Effect.sleep("30 seconds").pipe(Effect.andThen(Queue.offer(wake, undefined))),
      ),
      Effect.catch((error) => Effect.logWarning("Library embedding pass failed.", error)),
    ),
  ).pipe(Effect.forkScoped);
  // Memories embedded by another model are re-embedded on start.
  yield* Queue.offer(wake, undefined);

  const writeMemory: LibraryService["Service"]["writeMemory"] = Effect.fn(
    "LibraryService.writeMemory",
  )(function* (input) {
    const fields = [
      input.subject,
      input.text,
      input.source,
      input.collection ?? "",
      ...(input.people ?? []),
      ...(input.projects ?? []),
    ];
    for (const field of fields) {
      const secret = findSecret(field);
      if (secret !== undefined) return yield* new LibrarySecretError({ secret });
    }
    const memory: LibraryMemory = {
      id: LibraryMemoryId.make(`mem:${yield* random.uuidV4()}`),
      kind: input.kind,
      subject: input.subject,
      text: input.text,
      source: input.source,
      confidence: input.confidence ?? DEFAULT_CONFIDENCE,
      collection: input.collection ?? null,
      people: input.people ?? [],
      projects: input.projects ?? [],
      createdAt: DateTime.formatIso(yield* DateTime.now),
    };
    yield* store.upsert([memory]);
    yield* Queue.offer(wake, undefined);
    return memory;
  });

  const indexReference: LibraryService["Service"]["indexReference"] = Effect.fn(
    "LibraryService.indexReference",
  )(function* (reference, chunks) {
    const { meaning } = reference;
    const lines: ReadonlyArray<readonly [LibraryReferenceField, ReadonlyArray<string>]> = [
      ["gist", [meaning.gist]],
      ["decision", meaning.decisions],
      ["keyPoint", meaning.keyPoints],
      ["answer", meaning.answers],
      ["chunk", chunks],
    ];
    yield* store.removeReference(reference.id);
    yield* store.upsert(
      lines.flatMap(([field, texts]) =>
        texts.map((text, n) => ({
          id: lineId(reference.id, field, n),
          kind: "reference" as const,
          subject: reference.title,
          text,
          source: reference.id,
          confidence: 1,
          collection: reference.collection,
          people: meaning.people,
          projects: meaning.projects,
          createdAt: reference.updatedAt,
        })),
      ),
    );
    yield* Queue.offer(wake, undefined);
  });

  const forget: LibraryService["Service"]["forget"] = Effect.fn("LibraryService.forget")(
    function* (id) {
      if (!(yield* store.remove(id))) return yield* new LibraryMemoryNotFoundError({ id });
    },
  );

  const search: LibraryService["Service"]["search"] = Effect.fn("LibraryService.search")(
    function* (input) {
      const k = input.k ?? DEFAULT_K;
      // A reference has many lines, so read deeper than k to still find k distinct hits.
      const depth = Math.min(k * 6, 200);
      const filters = input.filters ?? {};
      const queryVector = yield* embedder.embed([input.query], "query").pipe(
        Effect.map((vectors) => vectors[0]),
        Effect.catchTags({ EmbedderUnavailableError: () => Effect.undefined }),
      );
      const [byMeaning, byKeyword] = yield* Effect.all(
        [
          queryVector === undefined
            ? Effect.succeed([])
            : store.nearest(queryVector, model, filters, depth),
          store.keyword(input.query, filters, depth),
        ],
        { concurrency: 2 },
      );
      const seen = new Set<string>();
      const best = fuse(byMeaning, byKeyword)
        .filter(({ entry }) => {
          const key = entry.kind === "reference" ? entry.source : entry.id;
          if (seen.has(key)) return false;
          seen.add(key);
          return true;
        })
        .slice(0, k);
      const cards = new Map(
        (yield* references.getMany(
          best.flatMap(({ entry }) => (entry.kind === "reference" ? [entry.source] : [])),
        )).map((reference) => [reference.id as string, reference]),
      );
      const hits = best.flatMap(({ entry, score, matchedBy }): LibrarySearchHit[] => {
        if (entry.kind !== "reference") {
          return [{ type: "memory", memory: { ...entry, kind: entry.kind }, score, matchedBy }];
        }
        const reference = cards.get(entry.source);
        if (reference === undefined) return [];
        return [
          {
            type: "reference",
            reference: {
              id: reference.id,
              title: reference.title,
              collection: reference.collection,
              sourceKind: reference.sourceKind,
              sourceUri: reference.sourceUri,
              path: reference.path,
              gist: reference.meaning.gist,
              field: fieldOf(entry),
              line: entry.text,
              updatedSinceSaved: reference.updatedSinceSaved,
            },
            score,
            matchedBy,
          },
        ];
      });
      return { hits, semantic: queryVector !== undefined };
    },
  );

  const stats: LibraryService["Service"]["stats"] = Effect.gen(function* () {
    const [counts, lines, names] = yield* Effect.all([
      store.counts(model),
      store.census,
      references.collections,
    ]);
    const collections = collectionStats(lines, names);
    const total = (key: "references" | "chunks" | "tokens") =>
      collections.reduce((sum, collection) => sum + collection[key], 0);
    return {
      memories: counts.memories,
      byKind: counts.byKind,
      references: total("references"),
      chunks: total("chunks"),
      tokens: total("tokens"),
      pendingEmbeddings: counts.pending,
      bytes: counts.bytes,
      collections,
      model: { ...embedder.model, state: yield* embedder.state },
    };
  }).pipe(Effect.withSpan("LibraryService.stats"));

  const storageError = (operation: string) => (cause: unknown) =>
    new LibraryStorageError({ operation, cause });

  type UsageRow = { readonly id: string; readonly useCount: number; readonly lastUsedAt: string };
  const usageOf = Effect.fn("LibraryService.usageOf")(function* (ids?: ReadonlyArray<string>) {
    const rows: ReadonlyArray<UsageRow> =
      ids !== undefined && ids.length === 0
        ? []
        : yield* sql<UsageRow>`
            SELECT id, use_count AS "useCount", last_used_at AS "lastUsedAt" FROM library_usage
            ${ids === undefined ? sql`` : sql`WHERE ${sql.in("id", ids)}`}
          `.pipe(Effect.mapError(storageError("read")));
    return new Map<string, Usage>(
      rows.map((row) => [row.id, { useCount: row.useCount, lastUsedAt: row.lastUsedAt }]),
    );
  });

  const markUsed: LibraryService["Service"]["markUsed"] = Effect.fn("LibraryService.markUsed")(
    function* (ids) {
      const now = DateTime.formatIso(yield* DateTime.now);
      for (const id of new Set(ids)) {
        yield* sql`
          INSERT INTO library_usage (id, use_count, last_used_at) VALUES (${id}, 1, ${now})
          ON CONFLICT (id) DO UPDATE SET
            use_count = use_count + 1, last_used_at = excluded.last_used_at
        `.pipe(Effect.mapError(storageError("write to")));
      }
    },
  );

  const editMemory: LibraryService["Service"]["editMemory"] = Effect.fn(
    "LibraryService.editMemory",
  )(function* (id, text) {
    const [entry] = yield* store.list({ kind: "memory", ids: [id] });
    if (entry === undefined) return yield* new LibraryMemoryNotFoundError({ id });
    const secret = findSecret(text);
    if (secret !== undefined) return yield* new LibrarySecretError({ secret });
    const memory = asMemory({ ...entry, text });
    yield* store.upsert([memory]);
    yield* Queue.offer(wake, undefined);
    return memory;
  });

  const remove: LibraryService["Service"]["remove"] = Effect.fn("LibraryService.remove")(
    function* (ids) {
      for (const id of ids) {
        const reference = yield* references.get(LibraryReferenceId.make(id));
        if (reference === undefined) {
          yield* store.remove(LibraryMemoryId.make(id));
          continue;
        }
        yield* store.removeReference(reference.id);
        yield* references.remove(reference.id);
        yield* fs.remove(reference.path, { force: true }).pipe(Effect.ignore);
      }
      yield* sql`DELETE FROM library_usage WHERE ${sql.in("id", ids)}`.pipe(
        Effect.mapError(storageError("delete from")),
      );
    },
  );

  const createCollection: LibraryService["Service"]["createCollection"] = (name) =>
    references.collection(name).pipe(Effect.asVoid);

  const renameCollection: LibraryService["Service"]["renameCollection"] = Effect.fn(
    "LibraryService.renameCollection",
  )(function* (from, to) {
    yield* references.renameCollection(from, to);
    yield* store.setCollection({ collection: from }, to);
  });

  const move: LibraryService["Service"]["move"] = Effect.fn("LibraryService.move")(
    function* (ids, collection) {
      const target = yield* references.collection(collection);
      const referenceIds = (yield* references.getMany(ids)).map((reference) => reference.id);
      yield* references.move(referenceIds, target.id);
      yield* store.setCollection(
        {
          ids: ids.filter((id) => !referenceIds.includes(LibraryReferenceId.make(id))),
          referenceIds,
        },
        target.name,
      );
    },
  );

  const browse: LibraryService["Service"]["browse"] = Effect.fn("LibraryService.browse")(
    function* (collection) {
      const [memories, saved, lines] = yield* Effect.all([
        store.list({ kind: "memory", collection }),
        collection === null ? Effect.succeed([]) : references.list(collection),
        store.census,
      ]);
      const usage = yield* usageOf([...memories.map((m) => m.id), ...saved.map((r) => r.id)]);
      const chunks = chunkCounts(lines);
      return {
        records: [
          ...saved.map((reference) =>
            referenceRecord(
              reference,
              chunks.get(reference.id) ?? 0,
              usage.get(reference.id) ?? NOT_USED,
            ),
          ),
          ...memories
            .map((entry) => memoryRecord(entry, usage.get(entry.id) ?? NOT_USED))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        ],
      };
    },
  );

  // A file that no longer reads back to its saved hash changed since; a thread that took
  // replies since it was saved is flagged by its refresh.
  const isStale = (reference: ReferenceIndex.StoredReference) =>
    reference.updatedSinceSaved
      ? Effect.succeed(true)
      : reference.source.type !== "file"
        ? Effect.succeed(false)
        : captureFile(reference.source.path).pipe(
            Effect.provide(fileContext),
            Effect.flatMap((captured) =>
              digest.digestHex(
                Digest.sha256,
                new TextEncoder().encode(redactSecrets(captured.text)),
              ),
            ),
            Effect.map((hash) => hash !== reference.contentHash),
            Effect.orElseSucceed(() => true),
          );

  const undoCutoff = Effect.map(DateTime.now, (now) =>
    DateTime.formatIso(DateTime.subtract(now, { days: UNDO_DAYS })),
  );

  const health: LibraryService["Service"]["health"] = Effect.gen(function* () {
    const now = yield* DateTime.now;
    const unusedSince = DateTime.formatIso(DateTime.subtract(now, { days: UNUSED_DAYS }));
    const [memories, saved, lines, usage, vectors] = yield* Effect.all([
      store.list({ kind: "memory" }),
      references.list(),
      store.census,
      usageOf(),
      Effect.all([
        store.vectors(model, { kind: "memory" }),
        store.vectors(model, { kind: "gist" }),
      ]),
    ]);
    const chunks = chunkCounts(lines);
    const byId = new Map<string, LibraryRecord>();
    for (const entry of memories) {
      byId.set(entry.id, memoryRecord(entry, usage.get(entry.id) ?? NOT_USED));
    }
    for (const reference of saved) {
      byId.set(
        reference.id,
        referenceRecord(
          reference,
          chunks.get(reference.id) ?? 0,
          usage.get(reference.id) ?? NOT_USED,
        ),
      );
    }
    const records = [...byId.values()];
    const stale = yield* Effect.filter(saved, isStale, { concurrency: 4 });

    const byCollection = new Map<string, LibraryStore.MemoryVector[]>();
    for (const row of vectors.flat()) {
      const key = row.memory.collection ?? "";
      byCollection.set(key, [...(byCollection.get(key) ?? []), row]);
    }
    const duplicates = [...byCollection.values()]
      .flatMap((rows) =>
        duplicateGroups(
          rows
            .toSorted((a, b) => b.memory.createdAt.localeCompare(a.memory.createdAt))
            .slice(0, DUPLICATE_SCAN_LIMIT),
        ),
      )
      .map(({ similarity, entries }) => ({
        similarity: Math.round(similarity * 1000) / 1000,
        records: entries.flatMap((entry) => {
          const record = byId.get(entry.kind === "reference" ? entry.source : entry.id);
          return record === undefined ? [] : [record];
        }),
      }))
      .sort((a, b) => b.similarity - a.similarity);

    const cutoff = yield* undoCutoff;
    yield* sql`DELETE FROM library_merges WHERE created_at < ${cutoff}`.pipe(
      Effect.mapError(storageError("delete from")),
    );
    const merges = yield* sql<{
      readonly id: string;
      readonly keptId: string;
      readonly title: string;
      readonly originals: string;
      readonly createdAt: string;
    }>`
      SELECT id, kept_id AS "keptId", title, originals_json AS originals, created_at AS "createdAt"
      FROM library_merges WHERE undone_at IS NULL ORDER BY created_at DESC
    `.pipe(Effect.mapError(storageError("read")));

    const limit = <A>(list: ReadonlyArray<A>) => list.slice(0, HEALTH_LIMIT);
    return {
      neverUsed: limit(records.filter((record) => record.useCount === 0)),
      unused: limit(
        records.filter((record) => record.lastUsedAt !== null && record.lastUsedAt < unusedSince),
      ),
      stale: limit(stale.flatMap((reference) => byId.get(reference.id) ?? [])),
      lowConfidence: limit(
        records.filter((record) => record.type === "memory" && record.confidence < LOW_CONFIDENCE),
      ),
      duplicates: limit(duplicates),
      merges: yield* Effect.forEach(merges, (row) =>
        decodeOriginals(row.originals).pipe(
          Effect.mapError(storageError("read")),
          Effect.map((originals) => ({
            id: row.id,
            keptId: row.keptId,
            title: row.title,
            mergedIds: originals.map((memory) => memory.id),
            createdAt: row.createdAt,
            undoUntil: DateTime.formatIso(
              DateTime.add(DateTime.makeUnsafe(row.createdAt), { days: UNDO_DAYS }),
            ),
          })),
        ),
      ),
    };
  }).pipe(Effect.withSpan("LibraryService.health"));

  const merge: LibraryService["Service"]["merge"] = Effect.fn("LibraryService.merge")(
    function* (ids) {
      const unique = [...new Set(ids)];
      const entries = yield* store.list({ kind: "memory", ids: unique });
      const missing = unique.find((id) => !entries.some((entry) => entry.id === id));
      if (missing !== undefined) return yield* new LibraryMemoryNotFoundError({ id: missing });
      const usage = yield* usageOf(unique);
      const [kept, ...merged] = entries.toSorted(
        (a, b) =>
          (usage.get(b.id)?.useCount ?? 0) - (usage.get(a.id)?.useCount ?? 0) ||
          b.createdAt.localeCompare(a.createdAt),
      );
      if (kept === undefined) return yield* new LibraryMemoryNotFoundError({ id: ids[0]! });
      const now = yield* DateTime.now;
      const id = `merge:${yield* random.uuidV4()}`;
      const originals = yield* encodeOriginals(merged.map(asMemory)).pipe(
        Effect.mapError(storageError("write to")),
      );
      yield* sql`
        INSERT INTO library_merges (id, kept_id, title, originals_json, created_at)
        VALUES (
          ${id}, ${kept.id}, ${kept.subject}, ${originals},
          ${DateTime.formatIso(now)}
        )
      `.pipe(Effect.mapError(storageError("write to")));
      for (const entry of merged) yield* store.remove(entry.id);
      return {
        id,
        keptId: kept.id,
        title: kept.subject,
        mergedIds: merged.map((entry) => entry.id),
        createdAt: DateTime.formatIso(now),
        undoUntil: DateTime.formatIso(DateTime.add(now, { days: UNDO_DAYS })),
      };
    },
  );

  const undoMerge: LibraryService["Service"]["undoMerge"] = Effect.fn("LibraryService.undoMerge")(
    function* (id) {
      const cutoff = yield* undoCutoff;
      const [row] = yield* sql<{ readonly originals: string }>`
        SELECT originals_json AS originals FROM library_merges
        WHERE id = ${id} AND undone_at IS NULL AND created_at >= ${cutoff}
      `.pipe(Effect.mapError(storageError("read")));
      if (row === undefined) return yield* new LibraryMergeNotFoundError({ id });
      const originals = yield* decodeOriginals(row.originals).pipe(
        Effect.mapError(storageError("read")),
      );
      yield* store.upsert(originals);
      const now = DateTime.formatIso(yield* DateTime.now);
      yield* sql`UPDATE library_merges SET undone_at = ${now} WHERE id = ${id}`.pipe(
        Effect.mapError(storageError("write to")),
      );
      yield* Queue.offer(wake, undefined);
    },
  );

  return LibraryService.of({
    writeMemory,
    indexReference,
    forget,
    editMemory,
    remove,
    createCollection,
    renameCollection,
    move,
    browse,
    health,
    merge,
    undoMerge,
    markUsed,
    search,
    stats,
    drain: tryDrain.pipe(Effect.asVoid),
  });
});

export const layer = Layer.effect(LibraryService, make);
