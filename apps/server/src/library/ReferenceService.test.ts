import { createStubEmailProvider, STUB_ADDRESS } from "@t3tools/comm-email";
import { createStubTransport } from "@t3tools/comm-slack";
import { ItemId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import { FetchHttpClient } from "effect/http";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as EmailConnection from "../comms/email/EmailConnection.ts";
import * as EmailIntake from "../comms/email/EmailIntake.ts";
import * as EmailReplies from "../comms/email/EmailReplies.ts";
import * as IntakeAgents from "../comms/IntakeAgents.ts";
import * as ItemIntake from "../comms/ItemIntake.ts";
import * as SlackConnection from "../comms/slack/SlackConnection.ts";
import * as SlackIntake from "../comms/slack/SlackIntake.ts";
import * as SlackReplies from "../comms/slack/SlackReplies.ts";
import * as SourceEventLog from "../comms/SourceEventLog.ts";
import * as TriageRuleService from "../comms/TriageRuleService.ts";
import * as ServerConfig from "../config.ts";
import * as ItemService from "../items/ItemService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { fakeEmbedder, layerAt, tempLibrary } from "./Library.testkit.ts";
import * as LibraryService from "./LibraryService.ts";
import * as ReferenceService from "./ReferenceService.ts";

const unused = () => Effect.die("not used by references");

// The sample workspace and inbox distill and draft from fixtures, so no model is reached.
const layer = () => {
  const directory = tempLibrary();
  return ReferenceService.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(SlackReplies.layer, EmailReplies.layer)),
    Layer.provide(Layer.mergeAll(IntakeAgents.layerSample, FetchHttpClient.layer)),
    Layer.provideMerge(Layer.mergeAll(SlackIntake.layer, EmailIntake.layer)),
    Layer.provideMerge(
      Layer.effect(
        SlackConnection.SlackConnection,
        Effect.gen(function* () {
          const transport = yield* createStubTransport();
          const session = { transport, identity: yield* transport.authTest };
          return SlackConnection.SlackConnection.of({
            status: Stream.never,
            manifest: unused(),
            events: Stream.never,
            session: Effect.succeed(session),
            connect: unused,
            disconnect: unused(),
            setWatch: unused,
            sampleEvent: unused(),
          });
        }),
      ),
    ),
    Layer.provideMerge(
      Layer.effect(
        EmailConnection.EmailConnection,
        Effect.gen(function* () {
          const session = { provider: yield* createStubEmailProvider(), address: STUB_ADDRESS };
          return EmailConnection.EmailConnection.of({
            status: Stream.never,
            events: Stream.never,
            session: Effect.succeed(session),
            authorize: unused,
            connect: unused,
            disconnect: unused(),
            sampleEvent: unused(),
          });
        }),
      ),
    ),
    Layer.provideMerge(
      Layer.mergeAll(SourceEventLog.layer, ItemService.layer, TriageRuleService.layer),
    ),
    Layer.provideMerge(Layer.mergeAll(Scheduler.layer, Digest.layerWebCrypto)),
    Layer.provideMerge(ServerConfig.layerTest(directory, { prefix: "t3-references-" })),
    Layer.provideMerge(layerAt(directory, fakeEmbedder("fake", 64))),
  );
};

it.effect("saves a Slack Item's thread, finds its decision, and refreshes only on change", () =>
  Effect.gen(function* () {
    const items = yield* ItemService.ItemService;
    const references = yield* ReferenceService.ReferenceService;
    const library = yield* LibraryService.LibraryService;
    const { transport } = (yield* (yield* SlackConnection.SlackConnection).session)!;
    const post = (text: string, threadTs?: string) =>
      transport.sendMessage({ channel: "C0INFRA", text, threadTs });

    const { ts: root } = yield* post("Uploads keep failing when S3 blips. Should we retry them?");
    yield* post("Backoff would cover it. Three attempts?", root);
    yield* post("Decided: retries are 3 attempts with exponential backoff, then we alert.", root);
    const item = yield* items.create(
      {
        kind: "reply",
        source: "slack",
        title: "Should we retry them?",
        externalRef: { type: "slack", teamId: "T0SAMPLE", channel: "C0INFRA", ts: root },
      },
      "agent",
    );
    yield* library.writeMemory({
      kind: "preference",
      subject: "Slack",
      text: "Keep Slack replies short, no emoji",
      source: "the user said",
    });

    const saved = yield* references.saveItem(item.id);
    expect((yield* items.get(saved.id)).events.at(-1)?.action).toBe("saveToLibrary");

    yield* library.drain;
    const { hits } = yield* library.search({ query: "what did we decide about retries?" });
    const card = hits[0]?.type === "reference" ? hits[0].reference : undefined;
    expect(card?.sourceUri).toMatch(/^https:\/\/sample-workspace\.slack\.com\/archives\/C0INFRA\//);
    expect(card?.line).toMatch(/retries are 3 attempts/);
    const first = yield* references.read(card!.id);
    expect(first.reference.meaning.decisions).toHaveLength(1);
    expect(first.reference.meaning.answers[0]).toMatch(/^What did we decide about retries/);
    expect(first.text).toContain("Decided: retries are 3 attempts");

    const unchanged = yield* references.refresh(card!.id);
    expect(unchanged.updatedSinceSaved).toBe(false);

    yield* post("Also agreed: every final failure is logged to #infra-alerts.", root);
    const refreshed = yield* references.refresh(card!.id);
    expect(refreshed.id).toBe(card!.id);
    expect(refreshed.updatedSinceSaved).toBe(true);
    expect(refreshed.meaning.decisions).toHaveLength(2);

    // A new question about retries is drafted with the reference in hand.
    yield* ItemIntake.ItemIntake.use((intake) =>
      intake.take({
        source: "slack",
        logRef: "D0PRIYA:1",
        who: "Priya Shah",
        where: null,
        externalRef: { type: "slack", teamId: "T0SAMPLE", channel: "D0PRIYA", ts: "1.000001" },
        conversation: {
          source: "Slack",
          where: "a DM with Priya Shah",
          me: "Cole",
          messages: [
            {
              author: "Priya Shah",
              at: "2026-12-14T10:00:00.000Z",
              text: "How many retries did we decide on for uploads?",
              files: [],
              mine: false,
            },
          ],
        },
        sample: true,
      }),
    );
    const [drafted] = (yield* items.list({ limit: 10 })).filter(
      (summary) =>
        summary.externalRef?.type === "slack" && summary.externalRef.channel === "D0PRIYA",
    );
    const { item: grounded } = yield* items.get(ItemId.make(drafted!.id));
    expect(grounded.draft?.provenance.map((used) => used.id)).toContain(card!.id);
    expect(grounded.draft?.proposed).toBe(grounded.draft?.text);
    expect((yield* items.usingLibraryEntry(card!.id)).map((used) => used.id)).toEqual([
      grounded.id,
    ]);
    expect((yield* library.health).neverUsed.map((record) => record.id)).not.toContain(card!.id);
  }).pipe(Effect.provide(layer())),
);

it.effect(
  "a dropped file shows in its collection's size, and a partial prune deletes only those",
  () =>
    Effect.gen(function* () {
      const items = yield* ItemService.ItemService;
      const references = yield* ReferenceService.ReferenceService;
      const library = yield* LibraryService.LibraryService;
      const reference = yield* references.addFile({
        name: "retries.md",
        text: "# Retries\n\nUploads retry three times with exponential backoff, then alert #infra.",
        collection: "Runbooks",
      });
      const stats = yield* library.stats;
      const runbooks = stats.collections.find((collection) => collection.name === "Runbooks");
      expect(runbooks).toMatchObject({ references: 1, memories: 0 });
      expect(runbooks!.chunks).toBeGreaterThan(0);
      expect(runbooks!.tokens).toBe(Math.ceil(runbooks!.bytes / 4));
      expect(stats.references).toBe(1);

      const stale = yield* library.writeMemory({
        kind: "fact",
        subject: "On-call",
        text: "Sam runs the on-call rotation",
        source: "test",
      });
      const kept = yield* library.writeMemory({
        kind: "fact",
        subject: "On-call",
        text: "Dana runs the on-call rotation",
        source: "test",
      });
      const entry = (id: string, title: string) => ({ id, title, reason: "stale" });
      const proposal = yield* items.create(
        {
          kind: "decision",
          source: "agent",
          status: "needs_you",
          title: "Remove 3 stale library entries?",
          externalRef: {
            type: "prune",
            entries: [
              entry(stale.id, "Sam runs on-call"),
              entry(kept.id, "Dana runs on-call"),
              entry(reference.id, reference.title),
            ],
          },
        },
        "agent",
      );
      const done = yield* references.prune(proposal.id, [stale.id, reference.id]);
      expect(done.status).toBe("done");

      const after = yield* library.stats;
      expect(after.memories).toBe(1);
      expect(after.references).toBe(0);
      expect(after.collections.find((collection) => collection.name === "Runbooks")).toMatchObject({
        references: 0,
        chunks: 0,
        bytes: 0,
      });
      const remaining = yield* library.browse(null);
      expect(remaining.records.map((record) => record.id)).toEqual([kept.id]);
    }).pipe(Effect.provide(layer())),
);
