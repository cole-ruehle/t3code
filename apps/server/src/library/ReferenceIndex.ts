import {
  IsoDateTime,
  LibraryMeaning,
  type LibraryReference,
  LibraryReferenceId,
  LibraryReferenceSourceKind,
  LibraryStorageError,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import * as HandledDatabase from "../handled/HandledDatabase.ts";
import { ReferenceSource } from "./capture/source.ts";

export interface StoredReference extends LibraryReference {
  readonly collectionId: string;
  readonly sourceKey: string;
  readonly source: ReferenceSource;
  readonly contentHash: string;
}

/** Collections and the references in them, in `handled.sqlite`; their vectors live in LanceDB. */
export class ReferenceIndex extends Context.Service<
  ReferenceIndex,
  {
    /** The collection with this name, made on first use. */
    readonly collection: (
      name: string,
    ) => Effect.Effect<{ readonly id: string; readonly name: string }, LibraryStorageError>;
    readonly byKey: (
      sourceKey: string,
    ) => Effect.Effect<StoredReference | undefined, LibraryStorageError>;
    readonly get: (
      id: LibraryReferenceId,
    ) => Effect.Effect<StoredReference | undefined, LibraryStorageError>;
    readonly getMany: (
      ids: ReadonlyArray<string>,
    ) => Effect.Effect<ReadonlyArray<StoredReference>, LibraryStorageError>;
    /** Every reference, or those in the named collection. */
    readonly list: (
      collection?: string,
    ) => Effect.Effect<ReadonlyArray<StoredReference>, LibraryStorageError>;
    readonly collections: Effect.Effect<ReadonlyArray<string>, LibraryStorageError>;
    readonly renameCollection: (
      from: string,
      to: string,
    ) => Effect.Effect<void, LibraryStorageError>;
    readonly move: (
      ids: ReadonlyArray<string>,
      collectionId: string,
    ) => Effect.Effect<void, LibraryStorageError>;
    readonly save: (reference: StoredReference) => Effect.Effect<void, LibraryStorageError>;
    readonly remove: (id: LibraryReferenceId) => Effect.Effect<boolean, LibraryStorageError>;
  }
>()("t3/library/ReferenceIndex") {}

export const DEFAULT_COLLECTION = "Inbox";

const ReferenceRow = Schema.Struct({
  id: LibraryReferenceId,
  collectionId: Schema.String,
  collection: Schema.String,
  title: Schema.String,
  sourceKind: LibraryReferenceSourceKind,
  sourceKey: Schema.String,
  source: Schema.fromJsonString(ReferenceSource),
  sourceUri: Schema.NullOr(Schema.String),
  path: Schema.String,
  contentHash: Schema.String,
  meaning: Schema.fromJsonString(LibraryMeaning),
  distilledBy: Schema.String,
  updatedSinceSaved: Schema.BooleanFromBit,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});

const storageError = (operation: string) => (cause: unknown) =>
  new LibraryStorageError({ operation, cause });

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "collection";

const make = Effect.gen(function* () {
  const { sql } = yield* HandledDatabase.HandledDatabase;
  const random = yield* SecureRandom.SecureRandom;

  const selectReferences = sql`
    SELECT
      r.id, r.collection_id AS "collectionId", c.name AS collection, r.title,
      r.source_kind AS "sourceKind", r.source_key AS "sourceKey", r.source_json AS source,
      r.source_uri AS "sourceUri", r.path, r.content_hash AS "contentHash",
      r.meaning_json AS meaning, r.distilled_by AS "distilledBy",
      r.updated_since_saved AS "updatedSinceSaved", r.created_at AS "createdAt",
      r.updated_at AS "updatedAt"
    FROM library_references r JOIN collections c ON c.id = r.collection_id
  `;

  const findById = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: ReferenceRow,
    execute: (id) => sql`${selectReferences} WHERE r.id = ${id}`,
  });
  const findByKey = SqlSchema.findOneOption({
    Request: Schema.String,
    Result: ReferenceRow,
    execute: (key) => sql`${selectReferences} WHERE r.source_key = ${key}`,
  });
  const findMany = SqlSchema.findAll({
    Request: Schema.Array(Schema.String),
    Result: ReferenceRow,
    execute: (ids) => sql`${selectReferences} WHERE ${sql.in("r.id", ids)}`,
  });
  const findAll = SqlSchema.findAll({
    Request: Schema.NullOr(Schema.String),
    Result: ReferenceRow,
    execute: (name) =>
      name === null
        ? sql`${selectReferences} ORDER BY r.updated_at DESC`
        : sql`${selectReferences} WHERE c.name = ${name} ORDER BY r.updated_at DESC`,
  });
  const encodeRow = Schema.encodeEffect(ReferenceRow);

  const collection: ReferenceIndex["Service"]["collection"] = Effect.fn(
    "ReferenceIndex.collection",
  )(
    function* (name) {
      const [found] = yield* sql<{ readonly id: string }>`
        SELECT id FROM collections WHERE name = ${name}
      `;
      if (found !== undefined) return { id: found.id, name };
      const id = `${slug(name)}-${(yield* random.uuidV4()).slice(0, 8)}`;
      const now = DateTime.formatIso(yield* DateTime.now);
      yield* sql`INSERT INTO collections (id, name, created_at) VALUES (${id}, ${name}, ${now})`;
      return { id, name };
    },
    Effect.mapError(storageError("write to")),
  );

  const byKey: ReferenceIndex["Service"]["byKey"] = (sourceKey) =>
    findByKey(sourceKey).pipe(
      Effect.map((row) => (row._tag === "Some" ? row.value : undefined)),
      Effect.mapError(storageError("read")),
    );

  const get: ReferenceIndex["Service"]["get"] = (id) =>
    findById(id).pipe(
      Effect.map((row) => (row._tag === "Some" ? row.value : undefined)),
      Effect.mapError(storageError("read")),
    );

  const getMany: ReferenceIndex["Service"]["getMany"] = (ids) =>
    ids.length === 0
      ? Effect.succeed([])
      : findMany(ids).pipe(Effect.mapError(storageError("read")));

  const list: ReferenceIndex["Service"]["list"] = (collection) =>
    findAll(collection ?? null).pipe(Effect.mapError(storageError("read")));

  const collections: ReferenceIndex["Service"]["collections"] = sql<{ readonly name: string }>`
    SELECT name FROM collections ORDER BY name
  `.pipe(
    Effect.map((rows) => rows.map((row) => row.name)),
    Effect.mapError(storageError("read")),
  );

  const renameCollection: ReferenceIndex["Service"]["renameCollection"] = (from, to) =>
    sql`UPDATE collections SET name = ${to} WHERE name = ${from}`.pipe(
      Effect.asVoid,
      Effect.mapError(storageError("write to")),
    );

  const move: ReferenceIndex["Service"]["move"] = (ids, collectionId) =>
    ids.length === 0
      ? Effect.void
      : sql`
          UPDATE library_references SET collection_id = ${collectionId} WHERE ${sql.in("id", ids)}
        `.pipe(Effect.asVoid, Effect.mapError(storageError("write to")));

  const save: ReferenceIndex["Service"]["save"] = Effect.fn("ReferenceIndex.save")(
    function* (reference) {
      const row = yield* encodeRow(reference);
      yield* sql`
        INSERT INTO library_references (
          id, collection_id, title, source_kind, source_key, source_json, source_uri, path,
          content_hash, meaning_json, distilled_by, updated_since_saved, created_at, updated_at
        ) VALUES (
          ${row.id}, ${row.collectionId}, ${row.title}, ${row.sourceKind}, ${row.sourceKey},
          ${row.source}, ${row.sourceUri}, ${row.path}, ${row.contentHash}, ${row.meaning},
          ${row.distilledBy}, ${row.updatedSinceSaved}, ${row.createdAt}, ${row.updatedAt}
        )
        ON CONFLICT (id) DO UPDATE SET
          collection_id = excluded.collection_id, title = excluded.title,
          source_json = excluded.source_json, source_uri = excluded.source_uri,
          path = excluded.path, content_hash = excluded.content_hash,
          meaning_json = excluded.meaning_json, distilled_by = excluded.distilled_by,
          updated_since_saved = excluded.updated_since_saved, updated_at = excluded.updated_at
      `;
    },
    Effect.mapError(storageError("write to")),
  );

  const remove: ReferenceIndex["Service"]["remove"] = Effect.fn("ReferenceIndex.remove")(
    function* (id) {
      const removed = yield* sql<{ readonly id: string }>`
        DELETE FROM library_references WHERE id = ${id} RETURNING id
      `;
      return removed.length > 0;
    },
    Effect.mapError(storageError("delete from")),
  );

  return ReferenceIndex.of({
    collection,
    byKey,
    get,
    getMany,
    list,
    collections,
    renameCollection,
    move,
    save,
    remove,
  });
});

export const layer = Layer.effect(ReferenceIndex, make);
