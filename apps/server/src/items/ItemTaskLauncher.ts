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
  type ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import * as ThreadLaunch from "../orchestration-v2/ThreadLaunchService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ItemService from "./ItemService.ts";

export type ItemTaskInput = ItemCreateInput & {
  readonly prompt: string;
  readonly projectId: ProjectId;
};

const RETRY_PROMPT =
  "The last run stopped before finishing. Pick up where it left off, then call item_complete.";

/** Starts task Items in their own thread, and carries Item actions into that thread. */
export class ItemTaskLauncher extends Context.Service<
  ItemTaskLauncher,
  {
    readonly launch: (input: ItemTaskInput) => Effect.Effect<Item, ItemError>;
    readonly act: (id: ItemId, action: ItemThreadAction) => Effect.Effect<Item, ItemError>;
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
  const random = yield* SecureRandom.SecureRandom;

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

  const launch: ItemTaskLauncher["Service"]["launch"] = Effect.fn("ItemTaskLauncher.launch")(
    function* (input) {
      const { prompt, modelSelection, ...fields } = input;
      const defaults = yield* projectDefaults(input.projectId);
      const model = modelSelection ?? defaults.defaultModelSelection ?? (yield* firstReadyModel);
      const threadId = ThreadId.make(yield* newId);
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
            text: `${prompt}\n\nThis is T3 Code Item ${item.id}. When you are done, call item_complete with that id and your outcome.`,
            attachments: [],
          },
          createdBy: "user",
          creationSource: "server",
        })
        .pipe(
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

  const retry = Effect.fn("ItemTaskLauncher.retry")(function* (item: Item) {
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
    return yield* items.transition(item.id, { type: "resume" }, "user");
  });

  const act: ItemTaskLauncher["Service"]["act"] = Effect.fn("ItemTaskLauncher.act")(
    function* (id, action) {
      yield* Effect.annotateCurrentSpan({ "item.id": id, "item.action": action.type });
      const { item } = yield* items.get(id);
      return action.type === "retry" ? yield* retry(item) : yield* respond(item, action);
    },
  );

  return ItemTaskLauncher.of({ launch, act });
});

export const layer = Layer.effect(ItemTaskLauncher, make);
