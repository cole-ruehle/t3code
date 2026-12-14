// oxlint-disable effecttsgo/node-builtin-import -- makes a temp database dir synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import {
  type OrchestrationV2DomainEvent,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
} from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as HandledDatabase from "../handled/HandledDatabase.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ItemService from "./ItemService.ts";
import * as ItemThreadReactor from "./ItemThreadReactor.ts";

const threadId = ThreadId.make("thread-task");
const requestId = RuntimeRequestId.make("request-1");

const layer = () =>
  ItemService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        HandledDatabase.layerFromPath(
          NodePath.join(
            NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-items-")),
            "handled.sqlite",
          ),
        ),
        Scheduler.layer,
        SecureRandom.layerWebCrypto,
      ),
    ),
  );

// Only the fields the reactor reads; the rest of each event does not reach it.
const event = (input: object) => ({ threadId, ...input }) as OrchestrationV2DomainEvent;

const approvalWaiting = event({
  type: "turn-item.updated",
  payload: {
    threadId,
    type: "approval_request",
    status: "waiting",
    requestId,
    requestKind: "command",
    title: "Bash",
    prompt: "rm -rf build",
  },
});

const requestSettled = (status: "resolved" | "cancelled") =>
  event({
    type: "runtime-request.updated",
    payload: { id: requestId, status, decision: "accept" },
  });

const runEnded = (status: "completed" | "failed") =>
  event({ type: "run.updated", payload: { status } });

const startTask = Effect.flatMap(ItemService.ItemService, (items) =>
  items.create(
    {
      kind: "task",
      source: "me",
      title: "Clean the build",
      status: "working",
      threadIds: [threadId],
      projectId: ProjectId.make("project-1"),
    },
    "user",
  ),
);

it.effect("an approval raises a decision that closes when answered in the thread", () =>
  Effect.gen(function* () {
    const items = yield* ItemService.ItemService;
    const handle = yield* ItemThreadReactor.makeHandle;
    const task = yield* startTask;

    yield* handle(approvalWaiting);
    yield* handle(approvalWaiting);
    const linked = yield* items.linkedTo(threadId);
    const decisions = linked.filter((item) => item.kind === "decision");
    expect(decisions).toHaveLength(1);
    expect(decisions[0]).toMatchObject({
      status: "needs_you",
      need: "rm -rf build",
      externalRef: { type: "runtime_request", requestId, tool: "Bash", detail: "rm -rf build" },
    });
    expect((yield* items.get(task.id)).item.status).toBe("needs_you");

    yield* handle(requestSettled("resolved"));
    expect((yield* items.get(decisions[0]!.id)).item).toMatchObject({
      status: "done",
      outcome: "Approved.",
    });
    expect((yield* items.get(task.id)).item).toMatchObject({ status: "working", need: null });
  }).pipe(Effect.provide(layer())),
);

it.effect("a run that ends without item_complete needs me; a failed one is flagged", () =>
  Effect.gen(function* () {
    const items = yield* ItemService.ItemService;
    const handle = yield* ItemThreadReactor.makeHandle;
    const task = yield* startTask;

    yield* handle(runEnded("completed"));
    expect((yield* items.get(task.id)).item).toMatchObject({
      status: "needs_you",
      flag: "no_outcome",
    });

    yield* items.transition(task.id, { type: "resume" }, "user");
    yield* handle(runEnded("failed"));
    expect((yield* items.get(task.id)).item).toMatchObject({ status: "needs_you", flag: "failed" });

    yield* items.transition(task.id, { type: "resume" }, "user");
    yield* items.transition(task.id, { type: "complete", outcome: "Cleaned." }, "agent");
    yield* handle(runEnded("completed"));
    expect((yield* items.get(task.id)).item).toMatchObject({ status: "done", outcome: "Cleaned." });
  }).pipe(Effect.provide(layer())),
);
