import { SourceCounts, SourceEvent, type SourceEventsSnapshot } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type * as SqlError from "effect/sql/SqlError";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as HandledDatabase from "../handled/HandledDatabase.ts";

export type SourceEventEntry = Omit<SourceEvent, "id" | "at">;

/** What each source (Slack now, email later) took in or dropped, and why. */
export class SourceEventLog extends Context.Service<
  SourceEventLog,
  {
    readonly record: (entry: SourceEventEntry) => Effect.Effect<void>;
    /** The newest events for a source and its last day's counts, then again after each burst. */
    readonly recent: (
      source: string,
    ) => Stream.Stream<SourceEventsSnapshot, SqlError.SqlError | Schema.SchemaError>;
  }
>()("t3/comms/SourceEventLog") {}

const KEEP_PER_SOURCE = 1_000;
const RECENT_LIMIT = 50;
const PREVIEW_LENGTH = 140;

const previewOf = (text: string) => {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > PREVIEW_LENGTH ? `${flat.slice(0, PREVIEW_LENGTH - 1)}…` : flat;
};

const make = Effect.gen(function* () {
  const { sql } = yield* HandledDatabase.HandledDatabase;
  const version = yield* SubscriptionRef.make(0);

  const readRecent = SqlSchema.findAll({
    Request: Schema.String,
    Result: SourceEvent,
    execute: (source) => sql`
      SELECT id, source, ref, decision, reason, title, context, preview, at
      FROM source_events WHERE source = ${source} ORDER BY id DESC LIMIT ${RECENT_LIMIT}
    `,
  });

  // Intake logs `drafted`, `task` or `review` when it makes an Item; every drop counts, filtered or triaged.
  const readCounts = SqlSchema.findAll({
    Request: Schema.Struct({ source: Schema.String, since: Schema.String }),
    Result: SourceCounts,
    execute: ({ source, since }) => sql`
      SELECT
        COUNT(*) FILTER (WHERE decision = 'accepted' AND reason = 'drafted') AS drafted,
        COUNT(*) FILTER (WHERE decision = 'accepted' AND reason IN ('task', 'review')) AS tasks,
        COUNT(*) FILTER (WHERE decision = 'dropped') AS dropped
      FROM source_events WHERE source = ${source} AND at >= ${since}
    `,
  });

  const snapshot = Effect.fn("SourceEventLog.snapshot")(function* (source: string) {
    const since = DateTime.formatIso(DateTime.subtract(yield* DateTime.now, { days: 1 }));
    const [events, counts] = yield* Effect.all([readRecent(source), readCounts({ source, since })]);
    return { events, last24h: counts[0] ?? { drafted: 0, tasks: 0, dropped: 0 } };
  });

  const record = Effect.fn("SourceEventLog.record")(
    function* (entry: SourceEventEntry) {
      const at = DateTime.formatIso(yield* DateTime.now);
      yield* sql`
      INSERT INTO source_events (source, ref, decision, reason, title, context, preview, at)
      VALUES (${entry.source}, ${entry.ref}, ${entry.decision}, ${entry.reason}, ${entry.title},
        ${entry.context}, ${previewOf(entry.preview)}, ${at})
    `;
      yield* sql`
      DELETE FROM source_events WHERE source = ${entry.source} AND id <= (
        SELECT id FROM source_events WHERE source = ${entry.source}
        ORDER BY id DESC LIMIT 1 OFFSET ${KEEP_PER_SOURCE}
      )
    `;
      yield* SubscriptionRef.update(version, (current) => current + 1);
    },
    Effect.catch((error) => Effect.logWarning("source event not recorded", error)),
  );

  return SourceEventLog.of({
    record,
    recent: (source) =>
      SubscriptionRef.changes(version).pipe(
        Stream.debounce(Duration.millis(300)),
        Stream.mapEffect(() => snapshot(source)),
      ),
  });
});

export const layer = Layer.effect(SourceEventLog, make);
