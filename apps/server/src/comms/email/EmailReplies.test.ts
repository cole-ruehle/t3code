// oxlint-disable effecttsgo/node-builtin-import -- makes a temp database dir synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { createStubEmailProvider, STUB_ADDRESS } from "@t3tools/comm-email";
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
import * as SourceEventLog from "../SourceEventLog.ts";
import * as TriageRuleService from "../TriageRuleService.ts";
import * as EmailConnection from "./EmailConnection.ts";
import * as EmailIntake from "./EmailIntake.ts";
import * as EmailReplies from "./EmailReplies.ts";

const unused = () => Effect.die("not used by email replies");

// The sample inbox drafts from fixtures, so no model, provider or project is reached.
const layer = () =>
  EmailReplies.layer.pipe(
    Layer.provide(IntakeAgents.layerSample),
    Layer.provide(layerLibrary(tempLibrary(), fakeEmbedder("fake", 16))),
    Layer.provideMerge(EmailIntake.layer),
    Layer.provideMerge(
      Layer.mergeAll(SourceEventLog.layer, ItemService.layer, TriageRuleService.layer),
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
      Layer.mergeAll(
        HandledDatabase.layerFromPath(
          NodePath.join(
            NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-email-replies-")),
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

const poll = Effect.gen(function* () {
  const session = yield* (yield* EmailConnection.EmailConnection).session;
  const intake = yield* EmailIntake.EmailIntake;
  return yield* intake.poll(session!);
});

const pollFresh = Effect.gen(function* () {
  const session = yield* (yield* EmailConnection.EmailConnection).session;
  yield* (yield* EmailIntake.EmailIntake).resetCursor(session!);
  yield* poll;
});

it.effect("drafts a direct question, mirrors it as a draft, and sends it in-thread", () =>
  Effect.gen(function* () {
    const items = yield* ItemService.ItemService;
    const replies = yield* EmailReplies.EmailReplies;
    const { sql } = yield* HandledDatabase.HandledDatabase;

    yield* pollFresh;
    const drafted = yield* awaitItem(
      (item) => item.hasDraft && item.status === "needs_you" && item.title.includes("offsite"),
    );
    const id = ItemId.make(drafted.id);
    const { item } = yield* items.get(id);
    expect(item.title).toBe("Priya Shah: Re: Q1 planning offsite");
    expect(item.draft?.text).toContain("infra roadmap");
    expect(yield* replies.syncDraft(id)).toMatch(/^stub-draft-/);

    const context = yield* replies.threadContext(id);
    const question = context.messages.find((message) => !message.mine)!;
    expect(question.text).not.toContain("wrote:");
    expect(question.quoted).toContain("Happy to help");
    expect(question.attachments).toEqual(["offsite-agenda.pdf"]);

    const sent = yield* replies.act(id, { type: "send" });
    expect(sent.status).toBe("done");
    expect(sent.outcome).toBe("Sent in Gmail.");
    const reply = (yield* replies.threadContext(id)).messages.at(-1)!;
    expect(reply.mine).toBe(true);
    expect(reply.text).toContain("infra roadmap");
    expect(reply.to.map((address) => address.email)).toEqual(["priya@sample.inbox"]);
    expect(reply.cc.map((address) => address.email)).toEqual(["sam@sample.inbox"]);
    const undo = yield* replies.act(id, { type: "undoSend" }).pipe(Effect.flip);
    expect(undo.message).toContain("can't unsend");

    const reasons = yield* sql<{ title: string; reason: string }>`
      SELECT title, reason FROM source_events WHERE source = 'email' AND decision = 'dropped'
    `;
    expect(Object.fromEntries(reasons.map((row) => [row.title, row.reason]))).toMatchObject({
      "The Weekly Byte": "mailing_list",
      "Acme Store": "promotions",
      "Sam Lee": "notification",
      "Sample Bank": "no_reply",
    });
  }).pipe(Effect.provide(layer())),
);

it.effect("closes the Item when I send the mirrored draft from Gmail", () =>
  Effect.gen(function* () {
    const replies = yield* EmailReplies.EmailReplies;

    yield* pollFresh;
    const drafted = yield* awaitItem(
      (item) => item.hasDraft && item.status === "needs_you" && item.title.includes("Lunch"),
    );
    yield* replies.syncDraft(ItemId.make(drafted.id));
    // The sample inbox sends the lunch thread's draft "from Gmail" before the next poll.
    yield* poll;
    const closed = yield* awaitItem((item) => item.id === drafted.id && item.status === "done");
    expect(closed.outcome).toBe("Handled in Gmail.");
  }).pipe(Effect.provide(layer())),
);
