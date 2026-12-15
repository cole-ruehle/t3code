import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Keyed by memory or reference id; a reference counts once however many of its lines matched.
  yield* sql`
    CREATE TABLE library_usage (
      id TEXT PRIMARY KEY,
      use_count INTEGER NOT NULL,
      last_used_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE library_merges (
      id TEXT PRIMARY KEY,
      kept_id TEXT NOT NULL,
      title TEXT NOT NULL,
      originals_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      undone_at TEXT
    )
  `;
});
