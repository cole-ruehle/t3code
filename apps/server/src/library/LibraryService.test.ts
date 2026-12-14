// oxlint-disable effecttsgo/node-builtin-import -- makes a temp library dir synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as Embedder from "./Embedder.ts";
import * as LibraryService from "./LibraryService.ts";
import * as LibraryStore from "./LibraryStore.ts";

// Bag of five-letter word roots: texts sharing roots point the same way.
const fakeEmbedder = (id: string, dimensions: number, available = () => true) =>
  Embedder.Embedder.of({
    model: { id, dimensions },
    state: Effect.sync(() => (available() ? "ready" : "installing")),
    embed: (texts) =>
      available()
        ? Effect.succeed(
            texts.map((text) => {
              const vector = new Float32Array(dimensions);
              for (const word of text.toLowerCase().match(/[a-z]+/g) ?? []) {
                let hash = 0;
                for (const char of word.slice(0, 5)) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
                vector[hash % dimensions]! += 1;
              }
              const norm = Math.hypot(...vector) || 1;
              return vector.map((value) => value / norm);
            }),
          )
        : Effect.fail(new Embedder.EmbedderUnavailableError({ state: "installing" })),
  });

const layerAt = (directory: string, embedder: Embedder.Embedder["Service"]) =>
  LibraryService.layer.pipe(
    Layer.provideMerge(LibraryStore.layerAt(directory)),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(Embedder.Embedder, embedder),
        SecureRandom.layerWebCrypto,
        NodeServices.layer,
      ),
    ),
  );

const tempLibrary = () => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-library-"));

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
    expect(result.hits[0]?.memory.text).toBe("Priya owns the DB migration");
    expect(result.hits[0]?.matchedBy).not.toBe("keyword");

    const byPerson = yield* library.search({ query: "backoff", filters: { person: "priya" } });
    expect(byPerson.hits.map((hit) => hit.memory.subject)).toEqual(["Priya"]);

    yield* library.forget(written[0]!.id);
    const after = yield* library.search({ query: "who handles migrations?" });
    expect(after.hits.map((hit) => hit.memory.subject)).not.toContain("Priya");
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
      expect(keywordOnly.hits[0]?.memory.subject).toBe("Priya");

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
