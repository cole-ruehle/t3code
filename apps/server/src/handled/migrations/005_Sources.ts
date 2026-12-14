import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Slack ts strings, per workspace: catch-up reads from here.
  yield* sql`
    CREATE TABLE slack_cursor (
      team_id TEXT PRIMARY KEY,
      ts TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE slack_seen (
      channel TEXT NOT NULL,
      ts TEXT NOT NULL,
      seen_at TEXT NOT NULL,
      PRIMARY KEY (channel, ts)
    )
  `;
  yield* sql`CREATE INDEX slack_seen_seen_at ON slack_seen (seen_at)`;

  // Threads I've posted in, so replies there count as needing me.
  yield* sql`
    CREATE TABLE slack_threads (
      channel TEXT NOT NULL,
      thread_ts TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (channel, thread_ts)
    )
  `;

  yield* sql`CREATE TABLE slack_watch_channels (channel TEXT PRIMARY KEY)`;

  yield* sql`
    CREATE TABLE source_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL,
      ref TEXT NOT NULL,
      decision TEXT NOT NULL,
      reason TEXT NOT NULL,
      title TEXT NOT NULL,
      context TEXT,
      preview TEXT NOT NULL,
      at TEXT NOT NULL
    )
  `;
  yield* sql`CREATE INDEX source_events_source_id ON source_events (source, id)`;
});
