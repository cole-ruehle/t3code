// oxlint-disable effecttsgo/node-builtin-import -- makes a temp database dir synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { createStubTransport, normalize, STUB_ME, type SlackRawMessage } from "@t3tools/comm-slack";
import { ItemId, type ItemSummary } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as HandledDatabase from "../../handled/HandledDatabase.ts";
import * as ItemService from "../../items/ItemService.ts";
import { fakeEmbedder, layerLibrary, tempLibrary } from "../../library/Library.testkit.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as IntakeAgents from "../IntakeAgents.ts";
import * as ItemIntake from "../ItemIntake.ts";
import * as SourceEventLog from "../SourceEventLog.ts";
import * as TriageRuleService from "../TriageRuleService.ts";
import * as SlackConnection from "./SlackConnection.ts";
import * as SlackIntake from "./SlackIntake.ts";
import * as SlackReplies from "./SlackReplies.ts";

const dm = (ts: string, user: string, text: string): SlackRawMessage => ({
  type: "message",
  channel: "D0PRIYA",
  channel_type: "im",
  ts,
  user,
  text,
});

const unused = () => Effect.die("not used by Slack replies");

// The sample workspace drafts from fixtures, so no model, provider or project is reached.
const layer = () =>
  SlackReplies.layer.pipe(
    Layer.provide(IntakeAgents.layerSample),
    Layer.provide(layerLibrary(tempLibrary(), fakeEmbedder("fake", 16))),
    Layer.provideMerge(SlackIntake.layer),
    Layer.provideMerge(
      Layer.mergeAll(SourceEventLog.layer, ItemService.layer, TriageRuleService.layer),
    ),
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
      Layer.mergeAll(
        HandledDatabase.layerFromPath(
          NodePath.join(
            NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-slack-replies-")),
            "handled.sqlite",
          ),
        ),
        Scheduler.layer,
        SecureRandom.layerWebCrypto,
      ),
    ),
  );

// The subscription opens with a snapshot, so an Item that already matches is found too.
const awaitItem = (matches: (item: ItemSummary) => boolean) =>
  Effect.flatMap(ItemService.ItemService, (items) =>
    items.subscribe().pipe(
      Stream.flatMap((event) =>
        Stream.fromIterable(event.type === "snapshot" ? event.items : [event.item]),
      ),
      Stream.filter(matches),
      Stream.runHead,
      Effect.map(Option.getOrThrow),
    ),
  );

const ingest = (raw: SlackRawMessage) =>
  Effect.gen(function* () {
    const session = yield* (yield* SlackConnection.SlackConnection).session;
    yield* (yield* SlackIntake.SlackIntake).ingest(session!, normalize(raw)!, {
      via: "socket",
      retryAttempt: 0,
    });
  });

it.effect("drafts a DM, sends and undoes it, then closes it when I answer in Slack", () =>
  Effect.gen(function* () {
    const items = yield* ItemService.ItemService;
    const replies = yield* SlackReplies.SlackReplies;

    yield* ingest(dm("1797001700.000001", "U0PRIYA", "Can we push the DB migration to Thursday?"));
    const drafted = yield* awaitItem((item) => item.status === "needs_you" && item.hasDraft);
    const id = ItemId.make(drafted.id);
    const { item, events } = yield* items.get(id);
    expect(item.kind).toBe("reply");
    expect(item.need).toContain("Thursday");
    expect(item.draft?.text).toContain("Thursday works");
    expect(events.find((event) => event.action === "triage")?.detail).toContain("source-data-");

    const sent = yield* replies.act(id, { type: "send" });
    expect(sent.status).toBe("done");
    const context = yield* replies.threadContext(id);
    expect(context.messages.some((message) => message.mine)).toBe(true);

    const undone = yield* replies.act(id, { type: "undoSend" });
    expect(undone.status).toBe("needs_you");
    expect(undone.externalRef?.type === "slack" && undone.externalRef.sent).toBeUndefined();
    expect((yield* replies.threadContext(id)).messages.some((message) => message.mine)).toBe(false);

    yield* ingest(dm("1797001790.000001", STUB_ME, "Thursday is fine."));
    const closed = yield* awaitItem(
      (candidate) => candidate.id === id && candidate.status === "done",
    );
    expect(closed.outcome).toBe("Handled in Slack.");
  }).pipe(Effect.provide(layer())),
);

it.effect("logs an FYI with its reason and makes no Item", () =>
  Effect.gen(function* () {
    yield* (yield* ItemIntake.ItemIntake).take({
      source: "slack",
      logRef: "D0PRIYA:1.1",
      who: "Priya Shah",
      where: null,
      externalRef: { type: "slack", teamId: "T0SAMPLE", channel: "D0PRIYA", ts: "1.1" },
      conversation: {
        source: "Slack",
        where: "a DM with Priya Shah",
        me: "you",
        messages: [
          {
            author: "Priya Shah",
            at: "2026-12-14T10:00:00.000Z",
            text: "The coffee machine on 3 is fixed.",
            files: [],
            mine: false,
          },
        ],
      },
      sample: true,
    });
    const { sql } = yield* HandledDatabase.HandledDatabase;
    const rows = yield* sql<{ decision: string; reason: string }>`
      SELECT decision, reason FROM source_events
    `;
    expect(rows).toEqual([{ decision: "dropped", reason: "fyi: an announcement, nothing asked" }]);
    expect(yield* (yield* ItemService.ItemService).list({ limit: 10 })).toEqual([]);
  }).pipe(Effect.provide(layer())),
);
