import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE items (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      source TEXT NOT NULL,
      status TEXT NOT NULL,
      title TEXT NOT NULL,
      need TEXT,
      outcome TEXT,
      draft_json TEXT,
      external_ref_json TEXT,
      project_id TEXT,
      snoozed_until TEXT,
      seen_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX items_status_updated_at ON items (status, updated_at)`;

  yield* sql`
    CREATE TABLE item_threads (
      item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
      thread_id TEXT NOT NULL,
      is_primary INTEGER NOT NULL,
      PRIMARY KEY (item_id, thread_id)
    )
  `;
  yield* sql`CREATE INDEX item_threads_thread_id ON item_threads (thread_id)`;

  yield* sql`
    CREATE TABLE item_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX item_events_item_id ON item_events (item_id, id)`;
});
