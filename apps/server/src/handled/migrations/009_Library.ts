import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE collections (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`
    INSERT INTO collections (id, name, created_at)
    VALUES ('inbox', 'Inbox', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  `;
  // A reference's vectors live in LanceDB; this is what its cards and refreshes read.
  yield* sql`
    CREATE TABLE library_references (
      id TEXT PRIMARY KEY,
      collection_id TEXT NOT NULL REFERENCES collections (id),
      title TEXT NOT NULL,
      source_kind TEXT NOT NULL,
      source_key TEXT NOT NULL UNIQUE,
      source_json TEXT NOT NULL,
      source_uri TEXT,
      path TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      meaning_json TEXT NOT NULL,
      distilled_by TEXT NOT NULL,
      updated_since_saved INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
});
