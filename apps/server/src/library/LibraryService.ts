import {
  type LibraryMemory,
  LibraryMemoryId,
  LibraryMemoryNotFoundError,
  type LibraryReference,
  type LibraryReferenceField,
  type LibraryReferenceId,
  type LibrarySearchHit,
  type LibrarySearchInput,
  type LibrarySearchResult,
  LibrarySecretError,
  type LibraryStats,
  type LibraryStorageError,
  type LibraryWriteMemoryInput,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";

import * as Embedder from "./Embedder.ts";
import * as LibraryStore from "./LibraryStore.ts";
import * as ReferenceIndex from "./ReferenceIndex.ts";
import { findSecret } from "./secretGuard.ts";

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
    /**
     * Replaces a reference's lines: its gist, each decision, key point and answer, and the raw
     * chunks, all pointing back to it. Vectors follow from the background embedder.
     */
    readonly indexReference: (
      reference: LibraryReference,
      chunks: ReadonlyArray<string>,
    ) => Effect.Effect<void, LibraryStorageError>;
    readonly dropReference: (id: LibraryReferenceId) => Effect.Effect<void, LibraryStorageError>;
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

const make = Effect.gen(function* () {
  const store = yield* LibraryStore.LibraryStore;
  const references = yield* ReferenceIndex.ReferenceIndex;
  const embedder = yield* Embedder.Embedder;
  const random = yield* SecureRandom.SecureRandom;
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

  const dropReference: LibraryService["Service"]["dropReference"] = (id) =>
    store.removeReference(id).pipe(Effect.withSpan("LibraryService.dropReference"));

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
    const counts = yield* store.counts(model);
    return {
      memories: counts.memories,
      byKind: counts.byKind,
      pendingEmbeddings: counts.pending,
      bytes: counts.bytes,
      model: { ...embedder.model, state: yield* embedder.state },
    };
  }).pipe(Effect.withSpan("LibraryService.stats"));

  return LibraryService.of({
    writeMemory,
    indexReference,
    dropReference,
    forget,
    search,
    stats,
    drain: tryDrain.pipe(Effect.asVoid),
  });
});

export const layer = Layer.effect(LibraryService, make);
