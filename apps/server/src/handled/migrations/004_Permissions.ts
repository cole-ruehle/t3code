import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Global rules store an empty project id so one primary key covers both scopes.
  yield* sql`
    CREATE TABLE permission_rules (
      scope TEXT NOT NULL,
      project_id TEXT NOT NULL,
      signature TEXT NOT NULL,
      value TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (scope, project_id, signature)
    )
  `;

  yield* sql`
    CREATE TABLE permission_denials (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      signature TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      project_id TEXT,
      item_id TEXT NOT NULL REFERENCES items (id) ON DELETE CASCADE,
      example TEXT NOT NULL,
      created_at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX permission_denials_item_id ON permission_denials (item_id)`;
});
