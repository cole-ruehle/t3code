import {
  type Item,
  type ItemError,
  type ItemId,
  ItemThreadError,
  ItemTransitionError,
  LibraryCaptureError,
  type LibraryMeaning,
  type LibraryReference,
  LibraryReferenceId,
  LibraryReferenceNotFoundError,
  type LibraryReferenceAddInput,
  type LibraryReferenceRead,
  LibraryStorageError,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { HttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";

import * as EmailReplies from "../comms/email/EmailReplies.ts";
import * as IntakeAgents from "../comms/IntakeAgents.ts";
import * as SlackIntake from "../comms/slack/SlackIntake.ts";
import * as SlackReplies from "../comms/slack/SlackReplies.ts";
import * as ServerConfig from "../config.ts";
import * as ItemService from "../items/ItemService.ts";
import { captureEmailThread } from "./capture/email.ts";
import { captureFile } from "./capture/file.ts";
import { captureSlackThread } from "./capture/slack.ts";
import {
  type Captured,
  parseReferenceSource,
  type ReferenceSource,
  sourceKey,
} from "./capture/source.ts";
import { captureUrl } from "./capture/url.ts";
import { chunk } from "./chunk.ts";
import { buildDistillPrompt, fixtureDistill, parseDistillReply } from "./distill.ts";
import * as LibraryService from "./LibraryService.ts";
import * as ReferenceIndex from "./ReferenceIndex.ts";
import { redactSecrets } from "./secretGuard.ts";

type ReferenceError = LibraryCaptureError | LibraryStorageError;

/** Docs, pages and threads saved whole: captured, distilled to their meaning, and embedded. */
export class ReferenceService extends Context.Service<
  ReferenceService,
  {
    /** Saves a source, or refreshes it when it was saved before. */
    readonly add: (
      input: LibraryReferenceAddInput,
    ) => Effect.Effect<LibraryReference, ReferenceError>;
    /** Saves the Slack or email thread an Item came from, and notes it on the Item. */
    readonly saveItem: (id: ItemId) => Effect.Effect<Item, ItemError>;
    /** Captures the source again; only a changed copy is distilled again. */
    readonly refresh: (
      id: LibraryReferenceId,
    ) => Effect.Effect<LibraryReference, ReferenceError | LibraryReferenceNotFoundError>;
    readonly read: (
      id: LibraryReferenceId,
    ) => Effect.Effect<LibraryReferenceRead, LibraryStorageError | LibraryReferenceNotFoundError>;
    readonly remove: (
      id: LibraryReferenceId,
    ) => Effect.Effect<void, LibraryStorageError | LibraryReferenceNotFoundError>;
    /** Saves a file sent by a client; the same name in a collection refreshes it. */
    readonly addFile: (input: {
      readonly name: string;
      readonly text: string;
      readonly collection: string;
    }) => Effect.Effect<LibraryReference, ReferenceError>;
    /** Approves a prune decision: deletes its entries, or only `ids` of them, and completes it. */
    readonly prune: (
      id: ItemId,
      ids: ReadonlyArray<string> | undefined,
    ) => Effect.Effect<Item, ItemError>;
  }
>()("t3/library/ReferenceService") {}

const READ_LIMIT = 40_000;
const FIXTURE_DISTILLER = "fixture distiller (no model call)";

const toReference = ({
  collectionId: _collectionId,
  sourceKey: _sourceKey,
  source: _source,
  contentHash: _contentHash,
  ...reference
}: ReferenceIndex.StoredReference): LibraryReference => reference;

const make = Effect.gen(function* () {
  const index = yield* ReferenceIndex.ReferenceIndex;
  const library = yield* LibraryService.LibraryService;
  const agents = yield* IntakeAgents.IntakeAgents;
  const items = yield* ItemService.ItemService;
  const slack = yield* SlackReplies.SlackReplies;
  const email = yield* EmailReplies.EmailReplies;
  const slackIntake = yield* SlackIntake.SlackIntake;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const digest = yield* Digest.Digest;
  const random = yield* SecureRandom.SecureRandom;
  const { stateDir } = yield* ServerConfig.ServerConfig;
  const context = yield* Effect.context<
    FileSystem.FileSystem | Path.Path | HttpClient.HttpClient
  >();
  // Two saves of one source must not both distill it.
  const writer = yield* Semaphore.make(1);
  const refsDir = path.join(stateDir, "library", "refs");

  const captureError = (error: { readonly message: string }) =>
    new LibraryCaptureError({ detail: error.message });

  const capture = (source: ReferenceSource): Effect.Effect<Captured, LibraryCaptureError> => {
    switch (source.type) {
      case "file":
        return captureFile(source.path).pipe(Effect.provide(context));
      case "url":
        return captureUrl(source.url).pipe(Effect.provide(context));
      case "slack":
        return slack
          .threadAt(source)
          .pipe(Effect.map(captureSlackThread), Effect.mapError(captureError));
      case "email":
        return email
          .threadAt(source.threadId)
          .pipe(Effect.map(captureEmailThread), Effect.mapError(captureError));
    }
  };

  // The cheap model writes the meaning; the sample workspace, or a failed call, uses the fixture.
  const distill = Effect.fn("ReferenceService.distill")(function* (captured: Captured) {
    const input = { title: captured.title, kind: captured.kind, text: captured.text };
    const fixture = { meaning: fixtureDistill(input), distilledBy: FIXTURE_DISTILLER };
    if (captured.sample) return fixture;
    const frameId = (yield* random.uuidV4().pipe(Effect.orDie)).slice(0, 8);
    const generated = yield* agents
      .generate("cheap", buildDistillPrompt({ ...input, frameId }))
      .pipe(Effect.result);
    if (generated._tag === "Failure") {
      yield* Effect.logWarning("reference distilled without a model", generated.failure);
      return fixture;
    }
    const meaning: LibraryMeaning | null = parseDistillReply(generated.success.reply);
    if (meaning === null) {
      yield* Effect.logWarning("the distill reply had no meaning record");
      return fixture;
    }
    return { meaning, distilledBy: generated.success.model };
  });

  const storageError = (operation: string) => (cause: unknown) =>
    new LibraryStorageError({ operation, cause });

  const ingest = Effect.fn("ReferenceService.ingest")(function* (
    source: ReferenceSource,
    collectionName: string | undefined,
  ) {
    const captured = yield* capture(source);
    // Sources are saved whole, so credentials in them are blanked rather than refused.
    const text = redactSecrets(captured.text);
    const title = redactSecrets(captured.title);
    const contentHash = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(text));
    const key = sourceKey(source);
    const existing = yield* index.byKey(key);
    if (existing !== undefined && existing.contentHash === contentHash)
      return toReference(existing);

    const { meaning, distilledBy } = yield* distill({ ...captured, title, text });
    const collection =
      existing !== undefined && collectionName === undefined
        ? { id: existing.collectionId, name: existing.collection }
        : yield* index.collection(collectionName ?? ReferenceIndex.DEFAULT_COLLECTION);
    const id = existing?.id ?? LibraryReferenceId.make(`ref:${yield* random.uuidV4()}`);
    const copyDir = path.join(refsDir, collection.id);
    const copyPath = path.join(copyDir, `${id.replace(/^ref:/, "")}.md`);
    yield* fs
      .makeDirectory(copyDir, { recursive: true })
      .pipe(Effect.mapError(storageError("write to")));
    yield* fs.writeFileString(copyPath, text).pipe(Effect.mapError(storageError("write to")));
    if (existing !== undefined && existing.collectionId !== collection.id) {
      yield* fs.remove(existing.path, { force: true }).pipe(Effect.ignore);
    }
    const now = DateTime.formatIso(yield* DateTime.now);
    const stored: ReferenceIndex.StoredReference = {
      id,
      title,
      collection: collection.name,
      collectionId: collection.id,
      sourceKind: source.type,
      sourceKey: key,
      source,
      sourceUri: captured.sourceUri,
      path: copyPath,
      contentHash,
      meaning,
      distilledBy,
      updatedSinceSaved: existing !== undefined,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    yield* index.save(stored);
    const reference = toReference(stored);
    yield* library.indexReference(reference, chunk(text));
    return reference;
  }, writer.withPermits(1));

  const requireReference = (id: LibraryReferenceId) =>
    index.get(id).pipe(
      Effect.filterOrFail(
        (stored) => stored !== undefined,
        () => new LibraryReferenceNotFoundError({ id }),
      ),
    );

  const add: ReferenceService["Service"]["add"] = Effect.fn("ReferenceService.add")(
    function* (input) {
      const source = parseReferenceSource(input.source);
      if (source === null) {
        return yield* new LibraryCaptureError({
          detail:
            "Give an absolute file path, an http(s) URL, a Slack permalink, or a Gmail thread id.",
        });
      }
      return yield* ingest(source, input.collection);
    },
  );

  const refresh: ReferenceService["Service"]["refresh"] = Effect.fn("ReferenceService.refresh")(
    function* (id) {
      const stored = yield* requireReference(id);
      return yield* ingest(stored.source, undefined);
    },
  );

  const read: ReferenceService["Service"]["read"] = Effect.fn("ReferenceService.read")(
    function* (id) {
      const stored = yield* requireReference(id);
      const text = yield* fs
        .readFileString(stored.path)
        .pipe(Effect.mapError(storageError("read")));
      return {
        reference: toReference(stored),
        text: text.slice(0, READ_LIMIT),
        truncated: text.length > READ_LIMIT,
      };
    },
  );

  const remove: ReferenceService["Service"]["remove"] = Effect.fn("ReferenceService.remove")(
    function* (id) {
      yield* requireReference(id);
      yield* library.remove([id]);
    },
  );

  const addFile: ReferenceService["Service"]["addFile"] = Effect.fn("ReferenceService.addFile")(
    function* (input) {
      const collection = yield* index.collection(input.collection);
      const directory = path.join(stateDir, "library", "imports", collection.id);
      const filePath = path.join(directory, path.basename(input.name));
      yield* fs
        .makeDirectory(directory, { recursive: true })
        .pipe(Effect.mapError(storageError("write to")));
      yield* fs
        .writeFileString(filePath, input.text)
        .pipe(Effect.mapError(storageError("write to")));
      return yield* add({ source: filePath, collection: collection.name });
    },
  );

  const prune: ReferenceService["Service"]["prune"] = Effect.fn("ReferenceService.prune")(
    function* (id, ids) {
      const { item } = yield* items.get(id);
      const ref = item.externalRef;
      if (ref?.type !== "prune") {
        return yield* new ItemThreadError({ detail: "Only a prune decision removes entries." });
      }
      if (item.status !== "needs_you") {
        return yield* new ItemTransitionError({ from: item.status, action: "approve" });
      }
      const chosen = ref.entries.filter((entry) => ids === undefined || ids.includes(entry.id));
      yield* library
        .remove(chosen.map((entry) => entry.id))
        .pipe(Effect.mapError((error) => new ItemThreadError({ detail: error.message })));
      const kept = ref.entries.length - chosen.length;
      return yield* items.transition(
        id,
        {
          type: "complete",
          outcome:
            kept === 0
              ? `Removed ${chosen.length} from the library.`
              : `Removed ${chosen.length} from the library and kept ${kept}.`,
        },
        "user",
      );
    },
  );

  const saveItem: ReferenceService["Service"]["saveItem"] = Effect.fn("ReferenceService.saveItem")(
    function* (id) {
      const { item } = yield* items.get(id);
      const ref = item.externalRef;
      const source: ReferenceSource | null =
        ref?.type === "slack"
          ? {
              type: "slack",
              channel: ref.channel,
              ts: ref.ts,
              ...(ref.threadTs === undefined ? {} : { threadTs: ref.threadTs }),
            }
          : ref?.type === "email"
            ? { type: "email", threadId: ref.threadId }
            : null;
      if (source === null) {
        return yield* new ItemThreadError({
          detail: "Only Slack and email Items can be saved to the library.",
        });
      }
      const reference = yield* ingest(source, undefined).pipe(
        Effect.mapError((error) => new ItemThreadError({ detail: error.message })),
      );
      yield* items.note(
        id,
        "saveToLibrary",
        `Saved "${reference.title}" to ${reference.collection}.\n\n${reference.meaning.gist}`,
        "user",
      );
      return (yield* items.get(id)).item;
    },
  );

  // A saved Slack thread stays live: a new message in it captures and distills it again.
  yield* (yield* slackIntake.subscribe).pipe(
    Stream.mapEffect(({ message }) =>
      message.threadTs === null
        ? Effect.void
        : index
            .byKey(sourceKey({ type: "slack", channel: message.channel, ts: message.threadTs }))
            .pipe(
              Effect.flatMap((stored) =>
                stored === undefined
                  ? Effect.void
                  : Effect.asVoid(ingest(stored.source, undefined)),
              ),
              Effect.catch((error) => Effect.logWarning("saved Slack thread not refreshed", error)),
            ),
    ),
    Stream.runDrain,
    Effect.forkScoped,
  );

  return ReferenceService.of({ add, saveItem, refresh, read, remove, addFile, prune });
});

export const layer = Layer.effect(ReferenceService, make);
