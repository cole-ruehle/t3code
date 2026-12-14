import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Gmail's historyId per mailbox: each poll reads the changes after it.
  yield* sql`
    CREATE TABLE email_cursor (
      account TEXT PRIMARY KEY,
      history_id TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  // Email dedupes by message id against its event log.
  yield* sql`CREATE INDEX source_events_source_ref ON source_events (source, ref)`;

  // The mailbox draft mirroring each reply Item's draft, and the draft revision it holds.
  yield* sql`
    CREATE TABLE email_drafts (
      item_id TEXT PRIMARY KEY,
      draft_id TEXT NOT NULL,
      revision INTEGER NOT NULL
    )
  `;
});
