// oxlint-disable effecttsgo/node-builtin-import -- Effect has no incremental digest or worker threads.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeWorkerThreads from "node:worker_threads";

import type { LibraryEmbedderState } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import { loadWordPiece, type WordPiece } from "./wordpiece.ts";

export class EmbedderUnavailableError extends Schema.TaggedError<EmbedderUnavailableError>()(
  "EmbedderUnavailableError",
  {
    state: Schema.Literals(["not-installed", "installing", "unavailable"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return `The embedding model is ${this.state}.`;
  }
}

export class EmbedderInstallError extends Schema.TaggedError<EmbedderInstallError>()(
  "EmbedderInstallError",
  { file: Schema.String, stage: Schema.Literals(["download", "verification"]) },
) {
  override get message(): string {
    return `Embedding model ${this.file} failed ${this.stage}.`;
  }
}

export class Embedder extends Context.Service<
  Embedder,
  {
    /** Stored beside every vector; a different id marks the vector for re-embedding. */
    readonly model: { readonly id: string; readonly dimensions: number };
    readonly state: Effect.Effect<LibraryEmbedderState>;
    /** Unit-length vectors, one per text. Starts the model's install when it is missing. */
    readonly embed: (
      texts: ReadonlyArray<string>,
      purpose: "query" | "passage",
    ) => Effect.Effect<ReadonlyArray<Float32Array>, EmbedderUnavailableError>;
  }
>()("t3/library/Embedder") {}

// BAAI's bge-small-en-v1.5 (MIT), pinned to a revision with checksums of the files we fetch.
const MODEL_ID = "bge-small-en-v1.5";
const DIMENSIONS = 384;
const REVISION = "5c38ec7c405ec4b44b94cc5a9bb96e735b38267a";
const FILES = [
  {
    name: "vocab.txt",
    path: "vocab.txt",
    bytes: 231_508,
    sha256: "07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3",
  },
  {
    name: "model.onnx",
    path: "onnx/model.onnx",
    bytes: 133_093_490,
    sha256: "828e1496d7fabb79cfa4dcd84fa38625c0d3d21da474a00f08db0f559940cf35",
  },
] as const;
const PIN = ".pin";
const MAX_TOKENS = 512;
const RETRY_AFTER_MS = 10 * 60_000;
// bge's retrieval instruction for short queries; passages are embedded as they are.
const QUERY_PREFIX = "Represent this sentence for searching relevant passages: ";

// Inference runs on its own thread so a batch never blocks the server's event loop. bge pools
// with the [CLS] token; vectors leave the worker already normalized.
const workerEntry = `(async () => {
  const { parentPort, workerData } = await import("node:worker_threads");
  const { createRequire } = await import("node:module");
  let session, ort;
  try {
    ort = createRequire(workerData.baseUrl)("onnxruntime-node");
    ort.env.logLevel = "error";
    session = await ort.InferenceSession.create(workerData.modelPath, {
      executionProviders: ["cpu"],
      graphOptimizationLevel: "all",
      intraOpNumThreads: 2,
      interOpNumThreads: 1,
    });
  } catch (error) {
    parentPort.postMessage({ type: "failed", error: String(error?.message ?? error) });
    return;
  }
  parentPort.postMessage({ type: "ready" });
  parentPort.on("message", async ({ id, batch }) => {
    try {
      const rows = batch.length;
      const width = Math.max(...batch.map((ids) => ids.length));
      const ids = new BigInt64Array(rows * width);
      const mask = new BigInt64Array(rows * width);
      batch.forEach((row, r) => row.forEach((token, t) => {
        ids[r * width + t] = BigInt(token);
        mask[r * width + t] = 1n;
      }));
      const feeds = {
        input_ids: new ort.Tensor("int64", ids, [rows, width]),
        attention_mask: new ort.Tensor("int64", mask, [rows, width]),
      };
      if (session.inputNames.includes("token_type_ids"))
        feeds.token_type_ids = new ort.Tensor("int64", new BigInt64Array(rows * width), [rows, width]);
      const out = (await session.run(feeds))[session.outputNames[0]];
      const dim = Number(out.dims[2]);
      const vectors = batch.map((_, r) => {
        const v = out.data.slice(r * width * dim, r * width * dim + dim);
        const norm = Math.hypot(...v) || 1;
        for (let i = 0; i < dim; i++) v[i] /= norm;
        return v;
      });
      parentPort.postMessage({ type: "vectors", id, vectors }, vectors.map((v) => v.buffer));
    } catch (error) {
      parentPort.postMessage({ type: "error", id, error: String(error?.message ?? error) });
    }
  });
})();`;

type WorkerReply =
  | { readonly type: "ready" }
  | { readonly type: "failed"; readonly error: string }
  | { readonly type: "vectors"; readonly id: number; readonly vectors: Float32Array[] }
  | { readonly type: "error"; readonly id: number; readonly error: string };

type Runner = {
  readonly run: (batch: ReadonlyArray<ReadonlyArray<number>>) => Promise<Float32Array[]>;
  readonly dispose: () => Promise<void>;
};

function startRunner(modelPath: string, onExit: () => void): Promise<Runner> {
  const worker = new NodeWorkerThreads.Worker(workerEntry, {
    eval: true,
    workerData: { baseUrl: import.meta.url, modelPath },
  });
  const pending = new Map<number, PromiseWithResolvers<Float32Array[]>>();
  const ready = Promise.withResolvers<Runner>();
  let nextId = 0;
  let stopped: Error | undefined;
  const stop = (error: Error) => {
    stopped ??= error;
    ready.reject(error);
    for (const request of pending.values()) request.reject(error);
    pending.clear();
  };
  worker.on("error", stop);
  worker.on("exit", (code) => {
    stop(new Error(`embedding worker exited (${code})`));
    onExit();
  });
  worker.on("message", (reply: WorkerReply) => {
    if (reply.type === "ready") return ready.resolve(runner);
    if (reply.type === "failed") return stop(new Error(reply.error));
    const request = pending.get(reply.id);
    pending.delete(reply.id);
    if (reply.type === "vectors") request?.resolve(reply.vectors);
    else request?.reject(new Error(reply.error));
  });
  // After the listeners: subscribing to messages refs the worker again.
  worker.unref();
  const runner: Runner = {
    run: (batch) => {
      if (stopped) return Promise.reject(stopped);
      const id = nextId++;
      const request = Promise.withResolvers<Float32Array[]>();
      pending.set(id, request);
      // oxlint-disable-next-line unicorn/require-post-message-target-origin -- a worker thread has no origin.
      worker.postMessage({ id, batch });
      return request.promise;
    },
    dispose: async () => {
      stop(new Error("embedding worker released"));
      await worker.terminate();
    },
  };
  return ready.promise;
}

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const http = yield* HttpClient.HttpClient;
  const config = yield* ServerConfig.ServerConfig;
  const clock = yield* Clock.Clock;
  const scope = yield* Effect.scope;
  const now = () => clock.currentTimeMillisUnsafe();
  const directory = path.join(config.stateDir, "library", "models");
  const folder = path.join(directory, MODEL_ID);

  let installed = false;
  let installing = false;
  let retryAt = 0;
  let loading: Promise<{ readonly runner: Runner; readonly wordPiece: WordPiece }> | undefined;

  const isInstalled = Effect.gen(function* () {
    if (installed) return true;
    const pin = yield* fs
      .readFileString(path.join(folder, PIN))
      .pipe(Effect.orElseSucceed(() => undefined));
    installed = pin === REVISION;
    return installed;
  });

  const download = Effect.fn("Embedder.download")(function* (
    file: (typeof FILES)[number],
    destination: string,
  ) {
    const url = `https://huggingface.co/BAAI/${MODEL_ID}/resolve/${REVISION}/${file.path}`;
    const response = yield* http
      .execute(HttpClientRequest.get(url))
      .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk));
    const hash = NodeCrypto.createHash("sha256");
    let received = 0;
    yield* response.stream.pipe(
      Stream.tap((chunk) =>
        Effect.suspend(() => {
          received += chunk.byteLength;
          if (received > file.bytes)
            return Effect.fail(
              new EmbedderInstallError({ file: file.name, stage: "verification" }),
            );
          hash.update(chunk);
          return Effect.void;
        }),
      ),
      Stream.run(fs.sink(destination, { flag: "wx", mode: 0o600 })),
    );
    if (received !== file.bytes || hash.digest("hex") !== file.sha256)
      return yield* new EmbedderInstallError({ file: file.name, stage: "verification" });
  });

  // Staging shares the install directory's filesystem so publishing is one rename.
  const install = Effect.fn("Embedder.install")(function* () {
    yield* fs.makeDirectory(directory, { recursive: true });
    const staging = yield* fs.makeTempDirectoryScoped({ directory, prefix: ".install-" });
    for (const file of FILES) yield* download(file, path.join(staging, file.name));
    yield* fs.writeFileString(path.join(staging, PIN), REVISION, { mode: 0o600 });
    yield* fs.remove(folder, { recursive: true, force: true });
    yield* fs.rename(staging, folder);
  }, Effect.scoped);

  const startInstall = Effect.suspend(() => {
    if (installing || now() < retryAt) return Effect.void;
    installing = true;
    return install().pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          retryAt = now() + RETRY_AFTER_MS;
        }).pipe(
          Effect.andThen(Effect.logWarning("Library embedding model install failed.", error)),
        ),
      ),
      Effect.ignore,
      Effect.ensuring(
        Effect.sync(() => {
          installing = false;
        }),
      ),
      Effect.forkIn(scope),
      Effect.asVoid,
    );
  });

  const acquire = () => {
    if (loading) return loading;
    const pending = NodeFSP.readFile(path.join(folder, "vocab.txt"), "utf8").then(async (vocab) => {
      const wordPiece = loadWordPiece(vocab);
      const runner = await startRunner(path.join(folder, "model.onnx"), () => {
        if (loading === pending) loading = undefined;
      });
      return { runner, wordPiece };
    });
    pending.catch(() => {
      if (loading !== pending) return;
      loading = undefined;
      installed = false;
      retryAt = now() + RETRY_AFTER_MS;
    });
    loading = pending;
    return pending;
  };

  yield* Effect.addFinalizer(() =>
    Effect.promise(async () => {
      const current = loading;
      loading = undefined;
      await current?.then(({ runner }) => runner.dispose()).catch(() => undefined);
    }),
  );

  const state: Embedder["Service"]["state"] = Effect.gen(function* () {
    if (installing) return "installing";
    if (now() < retryAt) return "unavailable";
    return (yield* isInstalled) ? "ready" : "not-installed";
  });

  const embed: Embedder["Service"]["embed"] = Effect.fn("Embedder.embed")(
    function* (texts, purpose) {
      if (texts.length === 0) return [];
      if (!(yield* isInstalled)) {
        yield* startInstall;
        return yield* new EmbedderUnavailableError({ state: "installing" });
      }
      if (!loading && now() < retryAt)
        return yield* new EmbedderUnavailableError({ state: "unavailable" });
      return yield* Effect.tryPromise({
        try: async () => {
          const { runner, wordPiece } = await acquire();
          const prefix = purpose === "query" ? QUERY_PREFIX : "";
          return runner.run(texts.map((text) => wordPiece.encode(prefix + text, MAX_TOKENS)));
        },
        catch: (cause) => new EmbedderUnavailableError({ state: "unavailable", cause }),
      });
    },
  );

  return Embedder.of({ model: { id: MODEL_ID, dimensions: DIMENSIONS }, state, embed });
});

export const layer = Layer.effect(Embedder, make);
