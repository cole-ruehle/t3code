import {
  CommandId,
  type Item,
  type ItemCreateInput,
  type ItemError,
  type ItemId,
  type ItemThreadAction,
  ItemThreadError,
  isProviderAvailable,
  MessageId,
  type ModelSelection,
  type OrchestrationV2ProviderFailure,
  type OrchestrationV2Run,
  type ProjectId,
  type RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import { latestRootProviderFailure } from "@t3tools/shared/orchestrationV2ThreadError";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Ref from "effect/Ref";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PermissionHiding from "../permissions/PermissionHiding.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ItemService from "./ItemService.ts";
import * as UnattendedPolicy from "./UnattendedPolicy.ts";

export type ItemTaskInput = ItemCreateInput & {
  readonly prompt: string;
  readonly projectId: ProjectId;
};

const RETRY_PROMPT =
  "The last run stopped before finishing. Pick up where it left off, then call item_complete.";

const TRANSIENT_RETRIES = 3;
const RUN_RETRY_BASE = Duration.seconds(30);

// Conservative: only a database read or busy write, where the same command id replays safely.
const isThreadLaunchError = Schema.is(ThreadLaunch.ThreadLaunchError);
const isTransientLaunchError = (error: unknown) =>
  isThreadLaunchError(error) &&
  (error.operation === "read-receipt" || Predicate.isTagged(error.cause, "SqlError"));

// Usage limits are not here: they resume at the reset instead.
const isTransientFailure = (failure: OrchestrationV2ProviderFailure | null) =>
  failure !== null &&
  (failure.class === "transport_error" ||
    (failure.class === "provider_error" && failure.retryable === true));

/** Starts task Items in their own thread, and carries Item actions into that thread. */
export class ItemTaskLauncher extends Context.Service<
  ItemTaskLauncher,
  {
    readonly launch: (input: ItemTaskInput) => Effect.Effect<Item, ItemError>;
    /** The model and runtime mode a task in this project starts with. */
    readonly defaults: (
      projectId: ProjectId,
    ) => Effect.Effect<
      { readonly modelSelection: ModelSelection; readonly runtimeMode: RuntimeMode },
      ItemError
    >;
    readonly act: (id: ItemId, action: ItemThreadAction) => Effect.Effect<Item, ItemError>;
    /**
     * Takes over a task's failed run when it can carry on unattended: a transient provider error
     * retries with backoff, and a usage limit resumes at its reset. False leaves it to a person.
     */
    readonly recover: (task: Item, run: OrchestrationV2Run) => Effect.Effect<boolean>;
  }
>()("t3/items/ItemTaskLauncher") {}

const threadError = (detail: string) => (cause: unknown) =>
  new ItemThreadError({
    detail: cause instanceof Error && cause.message ? `${detail}: ${cause.message}` : detail,
  });

const make = Effect.gen(function* () {
  const items = yield* ItemService.ItemService;
  const launches = yield* ThreadLaunch.ThreadLaunchService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const settings = yield* ServerSettings.ServerSettingsService;
  const orchestrator = yield* Orchestrator.OrchestratorV2;
  const hiding = yield* PermissionHiding.PermissionHiding;
  const random = yield* SecureRandom.SecureRandom;
  const scope = yield* Effect.scope;
  const runRetries = yield* Ref.make(new Map<ItemId, number>());

  const newId = random.uuidV4().pipe(Effect.orDie);

  const projectDefaults = Effect.fn("ItemTaskLauncher.projectDefaults")(function* (
    projectId: ProjectId,
  ) {
    const project = yield* projects
      .getById(projectId)
      .pipe(Effect.mapError(threadError("Could not read the project")));
    if (Option.isNone(project)) {
      return yield* new ItemThreadError({ detail: "The project no longer exists." });
    }
    const current = yield* settings.getSettings.pipe(
      Effect.mapError(threadError("Could not read settings")),
    );
    return resolveProjectSettings(current, projectId, project.value).settings;
  });

  const firstReadyModel = Effect.gen(function* () {
    const provider = (yield* providers.getProviders).find(
      (candidate) => candidate.enabled && isProviderAvailable(candidate),
    );
    const model =
      provider?.models.find((candidate) => candidate.isDefault && !candidate.isCustom) ??
      provider?.models[0];
    if (provider === undefined || model === undefined) {
      return yield* new ItemThreadError({
        detail: "No provider is ready to run the task. Set one up, then try again.",
      });
    }
    return { instanceId: provider.instanceId, model: model.slug } satisfies ModelSelection;
  });

  const defaults: ItemTaskLauncher["Service"]["defaults"] = Effect.fn("ItemTaskLauncher.defaults")(
    function* (projectId) {
      const settings = yield* projectDefaults(projectId);
      return {
        modelSelection: settings.defaultModelSelection ?? (yield* firstReadyModel),
        runtimeMode: settings.defaultRuntimeMode,
      };
    },
  );

  const launch: ItemTaskLauncher["Service"]["launch"] = Effect.fn("ItemTaskLauncher.launch")(
    function* (input) {
      const { prompt, modelSelection, ...fields } = input;
      const defaults = yield* projectDefaults(input.projectId);
      const model = modelSelection ?? defaults.defaultModelSelection ?? (yield* firstReadyModel);
      const threadId = ThreadId.make(yield* newId);
      const unavailable = yield* hiding.unavailable(input.projectId);
      const item = yield* items.create(
        { ...fields, kind: "task", status: "working", threadIds: [threadId] },
        "user",
      );
      // Code-changing work gets its own worktree; a plain folder runs where it is.
      const workspaceStrategy = (yield* launches.isNonGitProject(input.projectId))
        ? ({ type: "root" } as const)
        : ({ type: "worktree", baseRef: "HEAD" } as const);
      yield* launches
        .launch({
          commandId: CommandId.make(`item-task:${item.id}`),
          threadId,
          projectId: input.projectId,
          title: item.title,
          titleRenamed: true,
          modelSelection: model,
          runtimeMode: defaults.defaultRuntimeMode,
          interactionMode: "default",
          workspaceStrategy,
          initialMessage: {
            text: `${UnattendedPolicy.preamble({ itemId: item.id, unavailable })}\n\n${prompt}`,
            attachments: [],
          },
          createdBy: "user",
          creationSource: "server",
        })
        .pipe(
          Effect.retry({
            schedule: Schedule.exponential("2 seconds"),
            times: TRANSIENT_RETRIES,
            while: isTransientLaunchError,
          }),
          Effect.mapError(threadError("Could not start the task")),
          Effect.tapError((error) =>
            items
              .transition(
                item.id,
                { type: "needs_you", need: error.detail, flag: "failed" },
                "system",
              )
              .pipe(Effect.ignore),
          ),
        );
      return item;
    },
  );

  const primaryThread = (item: Item) => {
    const [threadId] = item.threadIds;
    return threadId === undefined || item.projectId === null
      ? Effect.fail(new ItemThreadError({ detail: "This Item has no thread to act in." }))
      : Effect.succeed({ threadId, projectId: item.projectId });
  };

  const respond = Effect.fn("ItemTaskLauncher.respond")(function* (
    item: Item,
    action: Exclude<ItemThreadAction, { readonly type: "retry" }>,
  ) {
    const ref = item.externalRef;
    if (ref?.type !== "runtime_request") {
      return yield* new ItemThreadError({ detail: "This Item is not waiting on an agent." });
    }
    yield* threads
      .dispatch({
        type: "runtime-request.respond",
        commandId: CommandId.make(`item-decision:${yield* newId}`),
        threadId: ref.threadId,
        requestId: ref.requestId,
        ...(action.type === "answer"
          ? { answers: action.answers }
          : { decision: action.type === "approve" ? "accept" : "decline" }),
        createdBy: "user",
        creationSource: "server",
      })
      .pipe(Effect.mapError(threadError("The agent did not take the answer")));
    // ItemThreadReactor closes the decision when the request resolves, as for an answer in the thread.
    return item;
  });

  const sendRetry = Effect.fn("ItemTaskLauncher.sendRetry")(function* (item: Item) {
    const { threadId, projectId } = yield* primaryThread(item);
    yield* threads
      .sendToThread({
        projectId,
        commandId: CommandId.make(`item-retry:${yield* newId}`),
        threadId,
        messageId: MessageId.make(`item-retry:${yield* newId}`),
        text: RETRY_PROMPT,
        attachments: [],
        mode: "queue",
        createdBy: "user",
        creationSource: "server",
      })
      .pipe(Effect.mapError(threadError("Could not start the retry")));
  });

  const retry = Effect.fn("ItemTaskLauncher.retry")(function* (item: Item) {
    yield* sendRetry(item);
    return yield* items.transition(item.id, { type: "resume" }, "user");
  });

  const recover: ItemTaskLauncher["Service"]["recover"] = Effect.fn("ItemTaskLauncher.recover")(
    function* (task, run) {
      const { turnItems } = yield* threads.getThreadRecords(run.threadId, ["turnItems"], {
        turnItemRunId: run.id,
        turnItemTypes: ["error"],
        turnItemStatuses: ["failed"],
      });
      const failure = latestRootProviderFailure(run, turnItems);
      if (failure?.class === "usage_limit" && failure.resetAt != null) {
        // Per thread, whatever the global setting: nobody is there to resume it by hand.
        yield* orchestrator.autoArmLimitRecovery({
          commandId: CommandId.make(`item-limit-arm:${run.id}`),
          threadId: run.threadId,
          limitRecovery: { runId: run.id, resetAt: failure.resetAt, autoResume: true },
        });
        return true;
      }
      if (!isTransientFailure(failure)) return false;
      const attempt = yield* Ref.modify(runRetries, (counts) => {
        const next = (counts.get(task.id) ?? 0) + 1;
        return [next, new Map(counts).set(task.id, next)] as const;
      });
      if (attempt > TRANSIENT_RETRIES) return false;
      yield* Effect.sleep(Duration.times(RUN_RETRY_BASE, 2 ** (attempt - 1))).pipe(
        Effect.andThen(sendRetry(task)),
        Effect.catch((error) =>
          items
            .transition(
              task.id,
              { type: "needs_you", need: error.detail, flag: "failed" },
              "system",
            )
            .pipe(Effect.ignore),
        ),
        Effect.forkIn(scope),
      );
      return true;
    },
    Effect.orElseSucceed(() => false),
  );

  const act: ItemTaskLauncher["Service"]["act"] = Effect.fn("ItemTaskLauncher.act")(
    function* (id, action) {
      yield* Effect.annotateCurrentSpan({ "item.id": id, "item.action": action.type });
      const { item } = yield* items.get(id);
      return action.type === "retry" ? yield* retry(item) : yield* respond(item, action);
    },
  );

  return ItemTaskLauncher.of({ launch, defaults, act, recover });
});

export const layer = Layer.effect(ItemTaskLauncher, make);
