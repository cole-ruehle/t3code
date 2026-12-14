// oxlint-disable effecttsgo/node-builtin-import -- makes a temp database dir synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { createStubEmailProvider, parseInvite, STUB_ADDRESS } from "@t3tools/comm-email";
import { ItemId, type ItemSummary } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";

import * as HandledDatabase from "../../handled/HandledDatabase.ts";
import * as ItemService from "../../items/ItemService.ts";
import * as Scheduler from "../../scheduling/Scheduler.ts";
import * as SourceEventLog from "../SourceEventLog.ts";
import * as EmailConnection from "./EmailConnection.ts";
import * as EmailIntake from "./EmailIntake.ts";
import * as InviteService from "./InviteService.ts";

const unused = () => Effect.die("not used by invites");

const layer = () =>
  InviteService.layer.pipe(
    Layer.provideMerge(
      Layer.effect(
        EmailConnection.EmailConnection,
        Effect.gen(function* () {
          const provider = yield* createStubEmailProvider();
          const session = { provider, address: STUB_ADDRESS };
          const intake = yield* EmailIntake.EmailIntake;
          return EmailConnection.EmailConnection.of({
            status: Stream.never,
            events: Stream.never,
            session: Effect.succeed(session),
            authorize: unused,
            connect: unused,
            disconnect: unused(),
            sampleEvent: provider.emitSample.pipe(Effect.andThen(intake.poll(session))),
          });
        }),
      ),
    ),
    Layer.provideMerge(EmailIntake.layer),
    Layer.provideMerge(Layer.mergeAll(SourceEventLog.layer, ItemService.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        HandledDatabase.layerFromPath(
          NodePath.join(
            NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-invites-")),
            "handled.sqlite",
          ),
        ),
        Scheduler.layer,
        SecureRandom.layerWebCrypto,
      ),
    ),
  );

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

const invite = (item: ItemSummary) =>
  item.externalRef?.type === "email" ? item.externalRef.invite : undefined;
const threadOf = (item: ItemSummary) =>
  item.externalRef?.type === "email" ? item.externalRef.threadId : "";

it.effect("answers invites, flags overlaps, and follows the organizer's update and cancel", () =>
  Effect.gen(function* () {
    const connection = yield* EmailConnection.EmailConnection;
    const invites = yield* InviteService.InviteService;
    const session = (yield* connection.session)!;
    yield* (yield* EmailIntake.EmailIntake).resetCursor(session);

    yield* connection.sampleEvent;
    const roadmap = yield* awaitItem((item) => item.title === "Infra roadmap review");
    yield* connection.sampleEvent;
    const budget = yield* awaitItem((item) => item.title === "Offsite budget sync");
    expect(roadmap).toMatchObject({ kind: "invite", status: "needs_you" });
    expect(invite(budget)?.partstat).toBe("NEEDS-ACTION");

    const accepted = yield* invites.act(ItemId.make(roadmap.id), {
      type: "accept",
      note: "See you there.",
    });
    expect(accepted).toMatchObject({ status: "done", outcome: "Accepted." });
    const reply = (yield* session.provider.getThread(threadOf(roadmap))).messages.at(-1)!;
    expect(reply.labels).toContain("SENT");
    expect(reply.to.map((address) => address.email)).toEqual(["priya@sample.inbox"]);
    expect(reply.text).toContain("See you there.");
    expect(parseInvite(reply.calendar!)).toMatchObject({
      method: "REPLY",
      attendees: [{ email: STUB_ADDRESS, partstat: "ACCEPTED" }],
    });

    const budgetContext = yield* invites.context(ItemId.make(budget.id));
    expect(budgetContext.conflicts.map((conflict) => conflict.title)).toEqual([
      "Infra roadmap review",
    ]);
    expect(budgetContext.conferenceUrl).toContain("teams.microsoft.com");

    yield* connection.sampleEvent;
    const moved = yield* awaitItem((item) => item.id === roadmap.id && item.status === "needs_you");
    expect(Date.parse(invite(moved)!.start) - Date.parse(invite(roadmap)!.start)).toBe(
      2 * 3_600_000,
    );
    expect(moved.outcome).toBeNull();
    expect((yield* invites.context(ItemId.make(budget.id))).conflicts).toEqual([]);

    yield* connection.sampleEvent;
    const cancelled = yield* awaitItem((item) => item.id === budget.id && item.status === "done");
    expect(cancelled.outcome).toBe("Cancelled by organizer");
    const late = yield* invites.act(ItemId.make(budget.id), { type: "accept" }).pipe(Effect.flip);
    expect(late.message).toContain("cancelled");

    const prep = yield* invites.act(ItemId.make(roadmap.id), { type: "draftPrepNotes" });
    expect(prep).toMatchObject({ kind: "task", status: "needs_you" });
    expect(prep.title).toBe("Prep notes: Infra roadmap review");
  }).pipe(Effect.provide(layer())),
);
