import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, TrimmedNonEmptyString } from "./baseSchemas.ts";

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

export const LibrarySearchFilters = Schema.Struct({
  kind: Schema.optional(LibraryMemoryKind),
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

export const LibrarySearchHit = Schema.Struct({
  memory: LibraryMemory,
  score: Schema.Number,
  matchedBy: Schema.Literals(["meaning", "keyword", "both"]),
});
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

export const LibraryStats = Schema.Struct({
  memories: NonNegativeInt,
  byKind: Schema.Record(LibraryMemoryKind, NonNegativeInt),
  /** Memories not yet embedded with the current model. */
  pendingEmbeddings: NonNegativeInt,
  bytes: NonNegativeInt,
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
  LibraryStorageError,
]);
export type LibraryError = typeof LibraryError.Type;
