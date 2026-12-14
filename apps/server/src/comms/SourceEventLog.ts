import { SourceEvent } from "@t3tools/contracts";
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
    /** The newest events for a source, then again after each burst of new ones. */
    readonly recent: (
      source: string,
    ) => Stream.Stream<ReadonlyArray<SourceEvent>, SqlError.SqlError | Schema.SchemaError>;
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
        Stream.mapEffect(() => readRecent(source)),
      ),
  });
});

export const layer = Layer.effect(SourceEventLog, make);
