// oxlint-disable effecttsgo/node-builtin-import -- makes a temp library dir synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as HandledDatabase from "../handled/HandledDatabase.ts";
import * as Embedder from "./Embedder.ts";
import * as LibraryService from "./LibraryService.ts";
import * as LibraryStore from "./LibraryStore.ts";
import * as ReferenceIndex from "./ReferenceIndex.ts";

// Bag of five-letter word roots: texts sharing roots point the same way.
export const fakeEmbedder = (id: string, dimensions: number, available = () => true) =>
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

/** A real library in `directory`; it shares the caller's `handled.sqlite`. */
export const layerLibrary = (directory: string, embedder: Embedder.Embedder["Service"]) =>
  LibraryService.layer.pipe(
    Layer.provideMerge(LibraryStore.layerAt(NodePath.join(directory, "lancedb"))),
    Layer.provideMerge(ReferenceIndex.layer),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.succeed(Embedder.Embedder, embedder),
        SecureRandom.layerWebCrypto,
        Digest.layerWebCrypto,
        NodeServices.layer,
      ),
    ),
  );

export const layerAt = (directory: string, embedder: Embedder.Embedder["Service"]) =>
  layerLibrary(directory, embedder).pipe(
    Layer.provideMerge(HandledDatabase.layerFromPath(NodePath.join(directory, "handled.sqlite"))),
  );

export const tempLibrary = () => NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-library-"));
