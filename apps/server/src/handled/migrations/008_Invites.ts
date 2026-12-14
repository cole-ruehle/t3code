import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // One row per meeting UID: its invite Item, the newest invite email's calendar text, and my answer.
  yield* sql`
    CREATE TABLE invites (
      uid TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      account TEXT NOT NULL,
      thread_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      partstat TEXT NOT NULL,
      sequence INTEGER NOT NULL,
      cancelled INTEGER NOT NULL DEFAULT 0,
      ics TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX invites_item ON invites (item_id)`;
  yield* sql`CREATE INDEX invites_accepted ON invites (partstat, start_at)`;
});
