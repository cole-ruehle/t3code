import * as Schema from "effect/Schema";

import {
  IsoDateTime,
  NonNegativeInt,
  ProjectId,
  ScheduledTaskId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ItemSummary } from "./items.ts";

export const LibraryMemoryId = TrimmedNonEmptyString.pipe(Schema.brand("LibraryMemoryId"));
export type LibraryMemoryId = typeof LibraryMemoryId.Type;

export const LibraryMemoryKind = Schema.Literals([
  "person",
  "project",
  "preference",
  "style",
  "decision",
  "fact",
]);
export type LibraryMemoryKind = typeof LibraryMemoryKind.Type;

const Confidence = Schema.Finite.check(Schema.isBetween({ minimum: 0, maximum: 1 }));
const Names = Schema.Array(TrimmedNonEmptyString.check(Schema.isMaxLength(80)));

export const LibraryMemory = Schema.Struct({
  id: LibraryMemoryId,
  kind: LibraryMemoryKind,
  subject: Schema.String,
  text: Schema.String,
  /** Where it was learned: a thread, a Slack permalink, a draft edit, or the user. */
  source: Schema.String,
  confidence: Confidence,
  collection: Schema.NullOr(Schema.String),
  people: Names,
  projects: Names,
  createdAt: IsoDateTime,
});
export type LibraryMemory = typeof LibraryMemory.Type;

export const LibraryWriteMemoryInput = Schema.Struct({
  kind: LibraryMemoryKind,
  subject: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  text: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
  source: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  confidence: Schema.optional(Confidence.annotate({ description: "0 to 1. Default: 0.8." })),
  collection: Schema.optional(TrimmedNonEmptyString.check(Schema.isMaxLength(80))),
  people: Schema.optional(Names.annotate({ description: "People it mentions." })),
  projects: Schema.optional(Names.annotate({ description: "Projects it concerns." })),
});
export type LibraryWriteMemoryInput = typeof LibraryWriteMemoryInput.Type;

export const LibraryReferenceId = TrimmedNonEmptyString.pipe(Schema.brand("LibraryReferenceId"));
export type LibraryReferenceId = typeof LibraryReferenceId.Type;

export const LibraryReferenceSourceKind = Schema.Literals(["file", "url", "slack", "email"]);
export type LibraryReferenceSourceKind = typeof LibraryReferenceSourceKind.Type;

/** What a reference means, written by one distill pass over its full copy. */
export const LibraryMeaning = Schema.Struct({
  gist: Schema.String,
  keyPoints: Schema.Array(Schema.String),
  /** What was decided, by whom, when. */
  decisions: Schema.Array(Schema.String),
  openQuestions: Schema.Array(Schema.String),
  /** Questions this reference answers, phrased the way someone would ask them. */
  answers: Schema.Array(Schema.String),
  people: Schema.Array(Schema.String),
  projects: Schema.Array(Schema.String),
  timeSpan: Schema.NullOr(Schema.String),
});
export type LibraryMeaning = typeof LibraryMeaning.Type;

export const LibraryReference = Schema.Struct({
  id: LibraryReferenceId,
  title: Schema.String,
  collection: Schema.String,
  sourceKind: LibraryReferenceSourceKind,
  /** Open original: the Slack permalink, Gmail thread, URL or file. */
  sourceUri: Schema.NullOr(Schema.String),
  /** The full copy, as normalized text. */
  path: Schema.String,
  meaning: LibraryMeaning,
  /** The model that wrote the meaning, or the fixture distiller. */
  distilledBy: Schema.String,
  /** The source changed after it was first saved. */
  updatedSinceSaved: Schema.Boolean,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type LibraryReference = typeof LibraryReference.Type;

export const LibraryReferenceField = Schema.Literals([
  "gist",
  "keyPoint",
  "decision",
  "answer",
  "chunk",
]);
export type LibraryReferenceField = typeof LibraryReferenceField.Type;

/** A reference as search shows it: its gist and the line that matched. */
export const LibraryReferenceCard = Schema.Struct({
  id: LibraryReferenceId,
  title: Schema.String,
  collection: Schema.String,
  sourceKind: LibraryReferenceSourceKind,
  sourceUri: Schema.NullOr(Schema.String),
  path: Schema.String,
  gist: Schema.String,
  field: LibraryReferenceField,
  line: Schema.String,
  updatedSinceSaved: Schema.Boolean,
});
export type LibraryReferenceCard = typeof LibraryReferenceCard.Type;

export const LibrarySearchFilters = Schema.Struct({
  kind: Schema.optional(
    Schema.Literals([...LibraryMemoryKind.literals, "reference"]).annotate({
      description: "`reference` returns only saved docs and threads.",
    }),
  ),
  collection: Schema.optional(TrimmedNonEmptyString),
  person: Schema.optional(TrimmedNonEmptyString),
  project: Schema.optional(TrimmedNonEmptyString),
  since: Schema.optional(IsoDateTime.annotate({ description: "Only memories written after." })),
});
export type LibrarySearchFilters = typeof LibrarySearchFilters.Type;

export const LibrarySearchInput = Schema.Struct({
  query: TrimmedNonEmptyString.check(Schema.isMaxLength(1000)),
  filters: Schema.optional(LibrarySearchFilters),
  k: Schema.optional(
    Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 })).annotate({
      description: "Default: 8.",
    }),
  ),
});
export type LibrarySearchInput = typeof LibrarySearchInput.Type;

const MatchedBy = Schema.Literals(["meaning", "keyword", "both"]);

export const LibrarySearchHit = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("memory"),
    memory: LibraryMemory,
    score: Schema.Number,
    matchedBy: MatchedBy,
  }),
  Schema.Struct({
    type: Schema.Literal("reference"),
    reference: LibraryReferenceCard,
    score: Schema.Number,
    matchedBy: MatchedBy,
  }),
]);
export type LibrarySearchHit = typeof LibrarySearchHit.Type;

export const LibrarySearchResult = Schema.Struct({
  hits: Schema.Array(LibrarySearchHit),
  /** False while the embedding model is unavailable; hits then come from keywords alone. */
  semantic: Schema.Boolean,
});
export type LibrarySearchResult = typeof LibrarySearchResult.Type;

export const LibraryEmbedderState = Schema.Literals([
  "not-installed",
  "installing",
  "ready",
  "unavailable",
]);
export type LibraryEmbedderState = typeof LibraryEmbedderState.Type;

/** One collection's share of the library; `bytes` and `tokens` count the stored text. */
export const LibraryCollectionStats = Schema.Struct({
  /** Null holds memories saved without a collection. */
  name: Schema.NullOr(Schema.String),
  references: NonNegativeInt,
  chunks: NonNegativeInt,
  memories: NonNegativeInt,
  bytes: NonNegativeInt,
  tokens: NonNegativeInt,
});
export type LibraryCollectionStats = typeof LibraryCollectionStats.Type;

export const LibraryStats = Schema.Struct({
  memories: NonNegativeInt,
  byKind: Schema.Record(LibraryMemoryKind, NonNegativeInt),
  references: NonNegativeInt,
  chunks: NonNegativeInt,
  /** Estimated tokens of stored text. */
  tokens: NonNegativeInt,
  /** Memories not yet embedded with the current model. */
  pendingEmbeddings: NonNegativeInt,
  /** On disk, vectors and indexes included. */
  bytes: NonNegativeInt,
  collections: Schema.Array(LibraryCollectionStats),
  model: Schema.Struct({
    id: Schema.String,
    dimensions: NonNegativeInt,
    state: LibraryEmbedderState,
  }),
});
export type LibraryStats = typeof LibraryStats.Type;

export const LibraryStatsInput = Schema.Struct({});
export type LibraryStatsInput = typeof LibraryStatsInput.Type;

export const LibraryForgetInput = Schema.Struct({ id: LibraryMemoryId });
export type LibraryForgetInput = typeof LibraryForgetInput.Type;

export const LibraryReferenceAddInput = Schema.Struct({
  source: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)).annotate({
    description:
      "An absolute path to a .md or .txt file, an http(s) URL, a Slack message permalink, or a Gmail thread id or URL.",
  }),
  collection: Schema.optional(
    TrimmedNonEmptyString.check(Schema.isMaxLength(80)).annotate({
      description: "Default: Inbox.",
    }),
  ),
});
export type LibraryReferenceAddInput = typeof LibraryReferenceAddInput.Type;

export const LibraryReferenceReadInput = Schema.Struct({ id: LibraryReferenceId });
export type LibraryReferenceReadInput = typeof LibraryReferenceReadInput.Type;

export const LibraryReferenceRead = Schema.Struct({
  reference: LibraryReference,
  /** The full copy, cut short when very long. */
  text: Schema.String,
  truncated: Schema.Boolean,
});
export type LibraryReferenceRead = typeof LibraryReferenceRead.Type;

/** A memory or a reference as the Library page and the gardener list it. */
export const LibraryRecord = Schema.Struct({
  id: Schema.String,
  type: Schema.Literals(["memory", "reference"]),
  /** A memory's kind, or the source a reference was saved from. */
  kind: Schema.Literals([...LibraryMemoryKind.literals, ...LibraryReferenceSourceKind.literals]),
  /** A memory's subject, or a reference's title. */
  title: Schema.String,
  /** A memory's text, or a reference's gist. */
  text: Schema.String,
  collection: Schema.NullOr(Schema.String),
  confidence: Confidence,
  link: Schema.NullOr(Schema.String),
  chunks: NonNegativeInt,
  useCount: NonNegativeInt,
  lastUsedAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
});
export type LibraryRecord = typeof LibraryRecord.Type;

export const LibraryMerge = Schema.Struct({
  id: Schema.String,
  keptId: Schema.String,
  title: Schema.String,
  mergedIds: Schema.Array(Schema.String),
  createdAt: IsoDateTime,
  undoUntil: IsoDateTime,
});
export type LibraryMerge = typeof LibraryMerge.Type;

export const LibraryHealth = Schema.Struct({
  neverUsed: Schema.Array(LibraryRecord),
  /** Used before, but not in 90 days. */
  unused: Schema.Array(LibraryRecord),
  /** Files that changed since they were saved, and threads with replies since. */
  stale: Schema.Array(LibraryRecord),
  lowConfidence: Schema.Array(LibraryRecord),
  /** Memories and reference gists over 0.92 cosine similarity within a collection. */
  duplicates: Schema.Array(
    Schema.Struct({ similarity: Schema.Number, records: Schema.Array(LibraryRecord) }),
  ),
  /** Merges that can still be undone. */
  merges: Schema.Array(LibraryMerge),
});
export type LibraryHealth = typeof LibraryHealth.Type;

export const LibraryHealthInput = Schema.Struct({});

export const LibraryMergeInput = Schema.Struct({
  ids: Schema.Array(LibraryMemoryId).check(Schema.isMinLength(2)).annotate({
    description: "Memory ids from one duplicate group. The most used, then newest, is kept.",
  }),
});
export type LibraryMergeInput = typeof LibraryMergeInput.Type;

export const LibraryBrowseInput = Schema.Struct({ collection: Schema.NullOr(Schema.String) });
export type LibraryBrowseInput = typeof LibraryBrowseInput.Type;

export const LibraryBrowseResult = Schema.Struct({ records: Schema.Array(LibraryRecord) });
export type LibraryBrowseResult = typeof LibraryBrowseResult.Type;

export const LibraryUsedByInput = Schema.Struct({ id: TrimmedNonEmptyString });

export const LibraryUsedByResult = Schema.Struct({ items: Schema.Array(ItemSummary) });
export type LibraryUsedByResult = typeof LibraryUsedByResult.Type;

const CollectionName = TrimmedNonEmptyString.check(Schema.isMaxLength(80));
const RecordIds = Schema.Array(TrimmedNonEmptyString).check(Schema.isMinLength(1));

/** Changes made from the Library page. Deletes are permanent. */
export const LibraryAction = Schema.Union([
  Schema.Struct({ type: Schema.Literal("createCollection"), name: CollectionName }),
  Schema.Struct({
    type: Schema.Literal("renameCollection"),
    from: Schema.String,
    to: CollectionName,
  }),
  Schema.Struct({ type: Schema.Literal("move"), ids: RecordIds, collection: CollectionName }),
  Schema.Struct({ type: Schema.Literal("delete"), ids: RecordIds }),
  Schema.Struct({
    type: Schema.Literal("editMemory"),
    id: LibraryMemoryId,
    text: TrimmedNonEmptyString.check(Schema.isMaxLength(2000)),
  }),
  /** A dropped .md or .txt file, sent whole so remote clients can add files too. */
  Schema.Struct({
    type: Schema.Literal("addFile"),
    name: TrimmedNonEmptyString.check(Schema.isMaxLength(200)),
    text: Schema.String.check(Schema.isMaxLength(2_000_000)),
    collection: CollectionName,
  }),
  Schema.Struct({ type: Schema.Literal("merge"), ids: LibraryMergeInput.fields.ids }),
  Schema.Struct({ type: Schema.Literal("undoMerge"), id: TrimmedNonEmptyString }),
]);
export type LibraryAction = typeof LibraryAction.Type;

export const LibraryActInput = Schema.Struct({ action: LibraryAction });
export type LibraryActInput = typeof LibraryActInput.Type;

/** The preset scheduled task's title, which also finds it again. */
export const LIBRARY_GARDENER_TITLE = "Library gardener";

export const LibrarySetUpGardenerInput = Schema.Struct({ projectId: ProjectId });

export const LibrarySetUpGardenerResult = Schema.Struct({
  taskId: ScheduledTaskId,
  /** False when the gardener was already set up. */
  created: Schema.Boolean,
});

export class LibraryMergeNotFoundError extends Schema.TaggedError<LibraryMergeNotFoundError>()(
  "LibraryMergeNotFoundError",
  { id: Schema.String },
) {
  override get message(): string {
    return `Merge ${this.id} was not found, or can no longer be undone.`;
  }
}

export class LibraryReferenceNotFoundError extends Schema.TaggedError<LibraryReferenceNotFoundError>()(
  "LibraryReferenceNotFoundError",
  { id: LibraryReferenceId },
) {
  override get message(): string {
    return `Reference ${this.id} was not found.`;
  }
}

/** The source could not be read; `detail` names the source's state, never its content. */
export class LibraryCaptureError extends Schema.TaggedError<LibraryCaptureError>()(
  "LibraryCaptureError",
  { detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

export class LibrarySecretError extends Schema.TaggedError<LibrarySecretError>()(
  "LibrarySecretError",
  { secret: Schema.String },
) {
  override get message(): string {
    return `The memory looks like it contains a credential (${this.secret}). Secrets are never stored in the library; leave the value out.`;
  }
}

export class LibraryMemoryNotFoundError extends Schema.TaggedError<LibraryMemoryNotFoundError>()(
  "LibraryMemoryNotFoundError",
  { id: LibraryMemoryId },
) {
  override get message(): string {
    return `Memory ${this.id} was not found.`;
  }
}

export class LibraryStorageError extends Schema.TaggedError<LibraryStorageError>()(
  "LibraryStorageError",
  { operation: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not ${this.operation} the library.`;
  }
}

export const LibraryError = Schema.Union([
  LibrarySecretError,
  LibraryMemoryNotFoundError,
  LibraryReferenceNotFoundError,
  LibraryCaptureError,
  LibraryMergeNotFoundError,
  LibraryStorageError,
]);
export type LibraryError = typeof LibraryError.Type;
