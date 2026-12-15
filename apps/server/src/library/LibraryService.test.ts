import type { LibrarySearchHit } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";

import { fakeEmbedder, layerAt, tempLibrary } from "./Library.testkit.ts";
import * as LibraryService from "./LibraryService.ts";

const memoryOf = (hit: LibrarySearchHit | undefined) =>
  hit?.type === "memory" ? hit.memory : undefined;

const memories = [
  { kind: "person", subject: "Priya", text: "Priya owns the DB migration", people: ["Priya"] },
  { kind: "decision", subject: "Retries", text: "Retry policy is three attempts with backoff" },
  { kind: "preference", subject: "Slack", text: "Keep Slack replies short, no emoji" },
] as const;

it.effect("finds a memory by meaning, filters by person, and forgets it", () =>
  Effect.gen(function* () {
    const library = yield* LibraryService.LibraryService;
    const written = yield* Effect.forEach(memories, (memory) =>
      library.writeMemory({ ...memory, source: "the user said" }),
    );
    yield* library.drain;

    const result = yield* library.search({ query: "who handles migrations?" });
    expect(result.semantic).toBe(true);
    expect(memoryOf(result.hits[0])?.text).toBe("Priya owns the DB migration");
    expect(result.hits[0]?.matchedBy).not.toBe("keyword");

    const byPerson = yield* library.search({ query: "backoff", filters: { person: "priya" } });
    expect(byPerson.hits.map((hit) => memoryOf(hit)?.subject)).toEqual(["Priya"]);

    yield* library.forget(written[0]!.id);
    const after = yield* library.search({ query: "who handles migrations?" });
    expect(after.hits.map((hit) => memoryOf(hit)?.subject)).not.toContain("Priya");
    const again = yield* library.forget(written[0]!.id).pipe(Effect.flip);
    expect(again._tag).toBe("LibraryMemoryNotFoundError");
  }).pipe(Effect.provide(layerAt(tempLibrary(), fakeEmbedder("fake-a", 64)))),
);

it.effect("rejects a Slack token and stores nothing", () =>
  Effect.gen(function* () {
    const library = yield* LibraryService.LibraryService;
    const error = yield* library
      .writeMemory({
        kind: "fact",
        subject: "Slack bot",
        text: `The bot token is ${["xoxb", "1234567890", "abcdefghijklmnop"].join("-")}`,
        source: "the user said",
      })
      .pipe(Effect.flip);
    expect(error._tag).toBe("LibrarySecretError");
    expect((yield* library.stats).memories).toBe(0);
  }).pipe(Effect.provide(layerAt(tempLibrary(), fakeEmbedder("fake-a", 64)))),
);

it.effect("re-embeds every memory after the model changes", () => {
  const directory = tempLibrary();
  let available = false;
  return Effect.gen(function* () {
    yield* Effect.gen(function* () {
      const library = yield* LibraryService.LibraryService;
      for (const memory of memories) yield* library.writeMemory({ ...memory, source: "test" });
      yield* library.drain;
      expect((yield* library.stats).pendingEmbeddings).toBe(0);
    }).pipe(Effect.provide(layerAt(directory, fakeEmbedder("fake-a", 64))));

    // Another model with other dimensions, still installing: memories wait and keywords answer.
    yield* Effect.gen(function* () {
      const library = yield* LibraryService.LibraryService;
      const waiting = yield* library.stats;
      expect(waiting.memories).toBe(3);
      expect(waiting.pendingEmbeddings).toBe(3);
      expect(waiting.model).toEqual({ id: "fake-b", dimensions: 32, state: "installing" });
      const keywordOnly = yield* library.search({ query: "migration" });
      expect(keywordOnly.semantic).toBe(false);
      expect(memoryOf(keywordOnly.hits[0])?.subject).toBe("Priya");

      available = true;
      yield* library.drain;
      expect((yield* library.stats).pendingEmbeddings).toBe(0);
      const semantic = yield* library.search({ query: "who handles migrations?" });
      expect(semantic.hits[0]?.matchedBy).not.toBe("keyword");
    }).pipe(
      Effect.provide(
        layerAt(
          directory,
          fakeEmbedder("fake-b", 32, () => available),
        ),
      ),
    );
  });
});

it.effect("health finds duplicates and unused memories, and a merge can be undone", () =>
  Effect.gen(function* () {
    const library = yield* LibraryService.LibraryService;
    const write = (text: string) =>
      library.writeMemory({ kind: "fact", subject: "Billing", text, source: "test" });
    const used = yield* write("Priya owns the billing migration");
    const twin = yield* write("Priya owns the billing migrations.");
    const other = yield* write("Invoices go out on the first of the month");
    yield* library.drain;
    yield* library.markUsed([used.id]);
    yield* TestClock.adjust("91 days");

    const health = yield* library.health;
    expect(health.duplicates.map((group) => group.records.map((record) => record.id))).toEqual([
      expect.arrayContaining([used.id, twin.id]),
    ]);
    expect(health.neverUsed.map((record) => record.id).toSorted()).toEqual(
      [twin.id, other.id].toSorted(),
    );
    expect(health.unused.map((record) => record.id)).toEqual([used.id]);

    const merged = yield* library.merge([twin.id, used.id]);
    expect(merged).toMatchObject({ keptId: used.id, mergedIds: [twin.id] });
    expect((yield* library.stats).memories).toBe(2);
    expect((yield* library.health).merges.map((merge) => merge.id)).toEqual([merged.id]);

    yield* library.undoMerge(merged.id);
    expect((yield* library.stats).memories).toBe(3);
    expect((yield* library.health).merges).toEqual([]);
    const again = yield* library.undoMerge(merged.id).pipe(Effect.flip);
    expect(again._tag).toBe("LibraryMergeNotFoundError");
  }).pipe(Effect.provide(layerAt(tempLibrary(), fakeEmbedder("fake-a", 64)))),
);
