// oxlint-disable effecttsgo/node-builtin-import -- makes a temp database dir synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { createStubTransport, normalize, type SlackSocketEvent } from "@t3tools/comm-slack";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";

import * as HandledDatabase from "../../handled/HandledDatabase.ts";
import * as SourceEventLog from "../SourceEventLog.ts";
import * as SlackIntake from "./SlackIntake.ts";

const layer = (dbPath: string) =>
  SlackIntake.layer.pipe(
    Layer.provideMerge(SourceEventLog.layer),
    Layer.provideMerge(HandledDatabase.layerFromPath(dbPath)),
  );

it.effect("dedupes and filters the sample workspace's catch-up, socket and sample messages", () => {
  const dbPath = NodePath.join(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-slack-intake-")),
    "handled.sqlite",
  );
  return Effect.gen(function* () {
    yield* TestClock.setTime(1_797_001_800_000);
    const intake = yield* SlackIntake.SlackIntake;
    const { sql } = yield* HandledDatabase.HandledDatabase;
    const transport = yield* createStubTransport();
    const session = { transport, identity: yield* transport.authTest };

    const received = yield* Queue.unbounded<SlackSocketEvent>();
    yield* Effect.forkScoped(
      transport.runSocket((signal) =>
        signal._tag === "event" ? Queue.offer(received, signal.event) : Effect.void,
      ),
    );
    yield* TestClock.adjust("10 seconds");
    yield* transport.emitSample;
    yield* transport.emitSample;
    const events = yield* Queue.takeN(received, 8);

    yield* intake.catchUp(session);
    for (const event of events) {
      yield* intake.ingest(session, normalize(event.event)!, {
        via: "socket",
        retryAttempt: event.retryAttempt,
      });
    }

    const rows = yield* sql<{ decision: string; reason: string }>`
      SELECT decision, reason FROM source_events ORDER BY id
    `;
    expect(rows.map((row) => `${row.decision}:${row.reason}`)).toEqual([
      "accepted:dm",
      "accepted:dm",
      "accepted:mention",
      "dropped:bot",
      "dropped:join",
      "dropped:own_message",
      "dropped:duplicate",
      "accepted:group_dm",
      // A reply in the thread my own message above joined.
      "accepted:thread",
    ]);
  }).pipe(Effect.provide(layer(dbPath)));
});
