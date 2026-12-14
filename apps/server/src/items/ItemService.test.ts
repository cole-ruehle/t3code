// oxlint-disable effecttsgo/node-builtin-import -- makes a temp database dir synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { type ItemStreamEvent, ThreadId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as HandledDatabase from "../handled/HandledDatabase.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ItemService from "./ItemService.ts";

const layerAt = (dbPath: string) =>
  ItemService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        HandledDatabase.layerFromPath(dbPath),
        Scheduler.layer,
        SecureRandom.layerWebCrypto,
      ),
    ),
  );

const subscribed = Effect.gen(function* () {
  const service = yield* ItemService.ItemService;
  const events = yield* Queue.unbounded<ItemStreamEvent>();
  yield* service.subscribe().pipe(
    Stream.runForEach((event) => Queue.offer(events, event)),
    Effect.forkScoped,
  );
  return events;
});

it.effect("streams a snapshot then deltas, and a snooze survives a restart and wakes", () => {
  const dbPath = NodePath.join(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-items-")),
    "handled.sqlite",
  );
  const threadId = ThreadId.make("thread-1");
  return Effect.gen(function* () {
    const id = yield* Effect.gen(function* () {
      const service = yield* ItemService.ItemService;
      const events = yield* subscribed;
      expect(yield* Queue.take(events)).toEqual({ type: "snapshot", items: [] });

      const created = yield* service.create(
        {
          kind: "decision",
          source: "agent",
          title: "Approve the migration?",
          status: "needs_you",
          draft: { text: "secret draft", attachments: [], provenance: [], revision: 1 },
          threadIds: [threadId],
        },
        "agent",
      );
      const delta = yield* Queue.take(events);
      expect(delta).toMatchObject({
        type: "upserted",
        item: { id: created.id, status: "needs_you", threadIds: [threadId], hasDraft: true },
      });
      expect(JSON.stringify(delta)).not.toContain("secret draft");

      yield* service.transition(
        created.id,
        { type: "snooze", until: "1970-01-01T00:01:00Z" },
        "user",
      );
      return created.id;
    }).pipe(Effect.scoped, Effect.provide(layerAt(dbPath)));

    yield* Effect.gen(function* () {
      const service = yield* ItemService.ItemService;
      const { item, events } = yield* service.get(id);
      expect(item).toMatchObject({ status: "snoozed", snoozedUntil: "1970-01-01T00:01:00.000Z" });
      expect(events.map((event) => event.action)).toEqual(["create", "snooze"]);

      const stream = yield* subscribed;
      yield* Queue.take(stream);
      yield* TestClock.adjust("65 seconds");
      expect(yield* Queue.take(stream)).toMatchObject({
        type: "upserted",
        item: { id, status: "needs_you", snoozedUntil: null },
      });
    }).pipe(Effect.scoped, Effect.provide(layerAt(dbPath)));
  });
});

it.effect("editDraft saves a new revision and an event without moving status", () => {
  const dbPath = NodePath.join(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-items-")),
    "handled.sqlite",
  );
  return Effect.gen(function* () {
    const service = yield* ItemService.ItemService;
    const created = yield* service.create(
      { kind: "reply", source: "me", title: "Answer Hannah", status: "needs_you" },
      "user",
    );
    const events = yield* subscribed;
    yield* Queue.take(events);

    yield* service.editDraft(created.id, "First pass", "user");
    yield* service.editDraft(created.id, "Second pass", "user");
    yield* service.editDraft(created.id, "Second pass", "user");

    expect(yield* Queue.take(events)).toMatchObject({
      type: "upserted",
      item: { id: created.id, status: "needs_you", hasDraft: true },
    });
    const { item, events: timeline } = yield* service.get(created.id);
    expect(item).toMatchObject({
      status: "needs_you",
      draft: { text: "Second pass", revision: 2 },
    });
    expect(timeline.map((event) => [event.action, event.toStatus])).toEqual([
      ["create", "needs_you"],
      ["editDraft", "needs_you"],
      ["editDraft", "needs_you"],
    ]);
  }).pipe(Effect.scoped, Effect.provide(layerAt(dbPath)));
});
