import type {
  Item,
  ItemExternalRef,
  OrchestrationV2DomainEvent,
  OrchestrationV2Run,
  OrchestrationV2RuntimeRequest,
  OrchestrationV2TurnItem,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as PermissionPolicy from "../permissions/PermissionPolicy.ts";
import { forkParked } from "../serverActivation.ts";
import * as ItemService from "./ItemService.ts";
import type { ItemTransitionInput } from "./ItemService.ts";
import * as ItemTaskLauncher from "./ItemTaskLauncher.ts";

type RequestTurnItem = Extract<
  OrchestrationV2TurnItem,
  { readonly type: "approval_request" | "user_input_request" }
>;

const APPROVAL_LABELS: Record<string, string> = {
  command: "Approve a command",
  "file-read": "Approve reading a file",
  "file-change": "Approve a file change",
  "mcp-elicitation": "Answer a tool's request",
  permission: "Approve a permission",
};

/** Moves task Items with the runs, approvals and questions of the threads they started. */
export class ItemThreadReactor extends Context.Service<
  ItemThreadReactor,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
  }
>()("t3/items/ItemThreadReactor") {}

const requestOf = (item: Item): Extract<ItemExternalRef, { type: "runtime_request" }> | null =>
  item.externalRef?.type === "runtime_request" ? item.externalRef : null;

const settledOutcome = (request: OrchestrationV2RuntimeRequest) => {
  if (request.status !== "resolved") return `No longer needed: the request was ${request.status}.`;
  if (request.answers !== undefined) return "Answered.";
  return request.decision === "decline" || request.decision === "cancel" ? "Denied." : "Approved.";
};

const decisionFor = (turnItem: RequestTurnItem, task: Item, signature: string | undefined) => {
  if (turnItem.type === "user_input_request") {
    const question = turnItem.questions[0]?.question;
    return {
      title: ItemService.clipTitle(question ?? `Answer a question · ${task.title}`),
      need: question ?? null,
      ref: {
        type: "runtime_request" as const,
        threadId: turnItem.threadId,
        requestId: turnItem.requestId,
        requestKind: "user_input",
        questions: turnItem.questions,
      },
    };
  }
  const detail = turnItem.prompt ?? turnItem.reason;
  return {
    title: ItemService.clipTitle(
      `${APPROVAL_LABELS[turnItem.requestKind] ?? "Approve"} · ${task.title}`,
    ),
    need: detail ?? null,
    ref: {
      type: "runtime_request" as const,
      threadId: turnItem.threadId,
      requestId: turnItem.requestId,
      requestKind: turnItem.requestKind,
      ...(turnItem.title === null ? {} : { tool: turnItem.title }),
      ...(detail === undefined ? {} : { detail }),
      ...(signature === undefined ? {} : { signature }),
    },
  };
};

/** The reaction to one domain event, apart from the event stream so it can be driven directly. */
export const makeHandle = Effect.gen(function* () {
  const items = yield* ItemService.ItemService;
  // Optional so the reactor runs without the ledger or launcher, as in tests that drive it directly.
  const policy = Option.getOrUndefined(
    yield* Effect.serviceOption(PermissionPolicy.PermissionPolicy),
  );
  const launcher = Option.getOrUndefined(
    yield* Effect.serviceOption(ItemTaskLauncher.ItemTaskLauncher),
  );

  // Another writer (a person acting on the Item) may have moved it first; that move stands.
  const move = (item: Item, action: ItemTransitionInput) =>
    items
      .transition(item.id, action, "system")
      .pipe(Effect.catchTags({ ItemTransitionError: () => Effect.void }));

  const raiseDecision = Effect.fnUntraced(function* (
    turnItem: RequestTurnItem,
    signature?: string,
  ) {
    const linked = yield* items.linkedTo(turnItem.threadId);
    const task = linked.find(ItemService.isOwnTask(turnItem.threadId));
    if (task === undefined) return;
    if (linked.some((item) => requestOf(item)?.requestId === turnItem.requestId)) return;
    const decision = decisionFor(turnItem, task, signature);
    yield* items.create(
      {
        kind: "decision",
        source: "agent",
        status: "needs_you",
        title: decision.title,
        ...(decision.need === null ? {} : { need: decision.need }),
        externalRef: decision.ref,
        threadIds: [turnItem.threadId],
        ...(task.projectId === null ? {} : { projectId: task.projectId }),
      },
      "system",
    );
    if (task.status === "working") yield* move(task, { type: "needs_you", need: decision.title });
  });

  const settleDecision = Effect.fnUntraced(function* (
    threadId: ThreadId,
    request: OrchestrationV2RuntimeRequest,
  ) {
    const linked = yield* items.linkedTo(threadId);
    const decision = linked.find((item) => requestOf(item)?.requestId === request.id);
    if (decision === undefined) return;
    if (decision.status === "needs_you") {
      yield* move(decision, { type: "complete", outcome: settledOutcome(request) });
    }
    const task = linked.find(ItemService.isOwnTask(threadId));
    const stillOpen = linked.some(
      (item) => item.id !== decision.id && requestOf(item) !== null && item.status === "needs_you",
    );
    if (task?.status === "needs_you" && task.flag === null && !stillOpen) {
      yield* move(task, { type: "resume" });
    }
  });

  const settleRun = Effect.fnUntraced(function* (
    threadId: ThreadId,
    failed: string | null,
    run?: OrchestrationV2Run,
  ) {
    const task = (yield* items.linkedTo(threadId)).find(ItemService.isOwnTask(threadId));
    if (task === undefined) return;
    if (
      run !== undefined &&
      task.status === "working" &&
      launcher !== undefined &&
      (yield* launcher.recover(task, run))
    ) {
      return;
    }
    if (failed !== null && (task.status === "working" || task.status === "needs_you")) {
      yield* move(task, { type: "needs_you", need: failed, flag: "failed" });
    } else if (failed === null && task.status === "working") {
      // item_complete marks a finished task done during its run; still working means no outcome.
      yield* move(task, {
        type: "needs_you",
        need: "Finished without reporting an outcome.",
        flag: "no_outcome",
      });
    }
  });

  // Runs for every domain event; most return before reading anything.
  return Effect.fnUntraced(
    function* (event: OrchestrationV2DomainEvent) {
      switch (event.type) {
        case "turn-item.updated": {
          const turnItem = event.payload;
          if (turnItem.status !== "waiting") return;
          if (turnItem.type === "user_input_request") return yield* raiseDecision(turnItem);
          if (turnItem.type !== "approval_request") return;
          const screened = policy === undefined ? null : yield* policy.screen(turnItem);
          if (screened?.settled) return;
          return yield* raiseDecision(turnItem, screened?.signature);
        }
        case "runtime-request.updated":
          if (event.payload.status !== "pending") {
            yield* settleDecision(event.threadId, event.payload);
          }
          return;
        case "run.updated":
          switch (event.payload.status) {
            case "completed":
              return yield* settleRun(event.threadId, null);
            case "failed":
              return yield* settleRun(event.threadId, "The run failed.", event.payload);
            case "interrupted":
              return yield* settleRun(event.threadId, "The run was interrupted.");
            default:
              return;
          }
        default:
          return;
      }
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("updating an Item from its thread failed", {
            threadId: event.threadId,
            eventType: event.type,
            cause,
          }),
        ),
      ),
  );
});

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const handle = yield* makeHandle;
  const start: ItemThreadReactor["Service"]["start"] = Effect.fn("ItemThreadReactor.start")(
    function* () {
      yield* forkParked(
        Stream.runForEach(engine.streamDomainEvents, handle).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Item thread event stream failed", { cause }),
          ),
        ),
      );
    },
  );

  return ItemThreadReactor.of({ start, handle });
});

export const layer = Layer.effect(ItemThreadReactor, make);
