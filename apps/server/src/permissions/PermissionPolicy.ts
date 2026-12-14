import {
  CommandId,
  type Item,
  type ItemError,
  type ItemId,
  type ItemPermissionAction,
  ItemThreadError,
  MessageId,
  type OrchestrationV2TurnItem,
  type PermissionRule,
  type PermissionRuleChange,
  PermissionScope,
  PermissionSignature,
  PermissionStorageError,
  type PermissionValue,
  PermissionValue as PermissionValueSchema,
  IsoDateTime,
  ProjectId,
  type RuntimeRequestId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import * as HandledDatabase from "../handled/HandledDatabase.ts";
import * as ItemService from "../items/ItemService.ts";
import * as ItemTaskLauncher from "../items/ItemTaskLauncher.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as PresenceService from "../presence/PresenceService.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as PermissionHiding from "./PermissionHiding.ts";
import * as PermissionReview from "./PermissionReview.ts";
import { requestExample, requestSignature } from "./signature.ts";

export type PermissionMode = "here" | "away";

/** `hidden` is an Ask-every-time request while nobody is there: denied as if never offered. */
export type PermissionVerdict = "approve" | "deny" | "hidden" | "prompt" | "hold";

/** Spec §7: Away, or any autonomous task, never waits on a person for a request. */
export const decide = (rule: PermissionValue | null, mode: PermissionMode): PermissionVerdict => {
  switch (rule) {
    case "allow":
      return "approve";
    case "deny":
      return "deny";
    case "ask":
      return mode === "here" ? "prompt" : "hidden";
    case null:
      return mode === "here" ? "prompt" : "hold";
  }
};

/** The project's rule when it has one, else the global rule. */
export const ruleFor = (
  rules: ReadonlyArray<PermissionRule>,
  signature: string,
  projectId: ProjectId | null,
): PermissionValue | null =>
  rules.find(
    (rule) =>
      rule.scope === "project" && rule.projectId === projectId && rule.signature === signature,
  )?.value ??
  rules.find((rule) => rule.scope === "global" && rule.signature === signature)?.value ??
  null;

const ALTERNATIVE = "Continue another way, or finish and state in your outcome what you need.";

const denialMessage = (verdict: "deny" | "hidden" | "hold", signature: string) => {
  switch (verdict) {
    case "deny":
      return `Denied: the user's permission rules deny \`${signature}\`. Continue another way.`;
    case "hidden":
      return `Denied: \`${signature}\` needs the user live, and they're away. ${ALTERNATIVE}`;
    case "hold":
      return `Denied: the user is away and hasn't decided on \`${signature}\`. ${ALTERNATIVE}`;
  }
};

type ApprovalTurnItem = Extract<OrchestrationV2TurnItem, { readonly type: "approval_request" }>;

interface Hold {
  readonly threadId: ThreadId;
  readonly projectId: ProjectId;
  readonly requestId: RuntimeRequestId;
  readonly signature: string;
  readonly example: string;
  readonly deadline: number;
}

export class PermissionPolicy extends Context.Service<
  PermissionPolicy,
  {
    /** Answers a new approval by the rules, or holds it for the auto-deny timeout. */
    readonly screen: (
      turnItem: ApprovalTurnItem,
    ) => Effect.Effect<{ readonly signature: string; readonly settled: boolean } | null>;
    readonly rules: Stream.Stream<ReadonlyArray<PermissionRule>>;
    readonly setRules: (
      changes: ReadonlyArray<PermissionRuleChange>,
    ) => Effect.Effect<void, PermissionStorageError>;
    readonly act: (id: ItemId, action: ItemPermissionAction) => Effect.Effect<Item, ItemError>;
  }
>()("t3/permissions/PermissionPolicy") {}

const RuleRow = Schema.Struct({
  scope: PermissionScope,
  projectId: Schema.String,
  signature: PermissionSignature,
  value: PermissionValueSchema,
  updatedAt: IsoDateTime,
});

const storageError = (operation: string) => (cause: unknown) =>
  new PermissionStorageError({ operation, cause });

const itemError = (error: PermissionStorageError) => new ItemThreadError({ detail: error.message });

const make = Effect.gen(function* () {
  const { sql } = yield* HandledDatabase.HandledDatabase;
  const items = yield* ItemService.ItemService;
  const itemTasks = yield* ItemTaskLauncher.ItemTaskLauncher;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const presence = yield* PresenceService.PresenceService;
  const projects = yield* ProjectService.ProjectService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const scheduler = yield* Scheduler.Scheduler;
  const hiding = yield* PermissionHiding.PermissionHiding;
  const review = yield* PermissionReview.PermissionReview;
  const random = yield* SecureRandom.SecureRandom;
  const newId = random.uuidV4().pipe(Effect.orDie);

  const readRules = SqlSchema.findAll({
    Request: Schema.Void,
    Result: RuleRow,
    execute: () => sql`
      SELECT scope, project_id AS "projectId", signature, value, updated_at AS "updatedAt"
      FROM permission_rules ORDER BY signature, scope
    `,
  });
  const loadRules = readRules(undefined).pipe(
    Effect.map((rows) =>
      rows.map((row): PermissionRule => ({
        ...row,
        projectId: row.scope === "project" ? ProjectId.make(row.projectId) : null,
      })),
    ),
    Effect.mapError(storageError("read")),
  );
  const rules = yield* SubscriptionRef.make(yield* loadRules.pipe(Effect.orDie));
  const holds = yield* Ref.make(new Map<RuntimeRequestId, Hold>());

  const isAutonomous = (threadId: ThreadId) =>
    items
      .linkedTo(threadId)
      .pipe(Effect.map((linked) => linked.some(ItemService.isOwnTask(threadId))));

  const modeOf = Effect.fnUntraced(function* (threadId: ThreadId) {
    if ((yield* presence.current).away) return "away" as const;
    return (yield* isAutonomous(threadId)) ? ("away" as const) : ("here" as const);
  });

  const threadContext = Effect.fnUntraced(function* (threadId: ThreadId) {
    const shell = yield* threads.getThreadShell(threadId);
    if (shell === null) return null;
    const project = yield* projects.getById(shell.projectId);
    const root = shell.worktreePath ?? Option.getOrUndefined(project)?.workspaceRoot ?? null;
    return { projectId: shell.projectId, root };
  });

  /** Answers through the same command as a click in the thread. */
  const respond = Effect.fnUntraced(function* (
    threadId: ThreadId,
    projectId: ProjectId,
    requestId: RuntimeRequestId,
    message: string | null,
  ) {
    const { runtimeRequests } = yield* threads.getThreadRecords(threadId, ["runtimeRequests"], {
      runtimeRequestStatuses: ["pending"],
    });
    const request = runtimeRequests.find((candidate) => candidate.id === requestId);
    if (request === undefined) return false;
    const capability = request.responseCapability;
    const feedback =
      message !== null && capability.type === "live" && capability.supportsFeedback === true
        ? message
        : undefined;
    yield* threads.dispatch({
      type: "runtime-request.respond",
      commandId: CommandId.make(`permission-policy:${yield* newId}`),
      threadId,
      requestId,
      decision: message === null ? "accept" : "decline",
      ...(feedback === undefined ? {} : { feedback }),
      createdBy: "system",
      creationSource: "server",
    });
    // Providers without decline feedback hear why through the running turn instead.
    if (message !== null && feedback === undefined) {
      yield* threads
        .sendToThread({
          projectId,
          commandId: CommandId.make(`permission-policy:${yield* newId}`),
          threadId,
          messageId: MessageId.make(`permission-policy:${yield* newId}`),
          text: message,
          attachments: [],
          mode: "steer",
          createdBy: "system",
          creationSource: "server",
        })
        .pipe(Effect.ignore);
    }
    return true;
  });

  const screen: PermissionPolicy["Service"]["screen"] = Effect.fn("PermissionPolicy.screen")(
    function* (turnItem) {
      const context = yield* threadContext(turnItem.threadId);
      if (context === null) return null;
      const signature = requestSignature(turnItem, context.root);
      const verdict = decide(
        ruleFor(yield* SubscriptionRef.get(rules), signature, context.projectId),
        yield* modeOf(turnItem.threadId),
      );
      if (verdict === "prompt") return { signature, settled: false };
      if (verdict === "hold") {
        const minutes = (yield* settings.getSettings).autoDenyMinutes;
        const now = DateTime.toEpochMillis(yield* DateTime.now);
        // A request's card updates while it waits; its first deadline stands.
        yield* Ref.update(holds, (current) =>
          current.has(turnItem.requestId)
            ? current
            : new Map(current).set(turnItem.requestId, {
                threadId: turnItem.threadId,
                projectId: context.projectId,
                requestId: turnItem.requestId,
                signature,
                example: requestExample(turnItem),
                deadline: now + minutes * 60_000,
              }),
        );
        return { signature, settled: false };
      }
      const settled = yield* respond(
        turnItem.threadId,
        context.projectId,
        turnItem.requestId,
        verdict === "approve" ? null : denialMessage(verdict, signature),
      );
      return { signature, settled };
    },
    (effect, turnItem) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("screening a request by permission rules failed", {
            threadId: turnItem.threadId,
            cause,
          }).pipe(Effect.as(null)),
        ),
      ),
  );

  // A person who came back answers a held request themselves, unless it's an autonomous task's.
  const expireHolds = Effect.gen(function* () {
    const now = DateTime.toEpochMillis(yield* DateTime.now);
    const due = [...(yield* Ref.get(holds)).values()].filter((hold) => hold.deadline <= now);
    if (due.length === 0) return;
    yield* Ref.update(holds, (current) => {
      const next = new Map(current);
      for (const hold of due) next.delete(hold.requestId);
      return next;
    });
    yield* Effect.forEach(
      due,
      (hold) =>
        Effect.gen(function* () {
          if ((yield* modeOf(hold.threadId)) === "here") return;
          const denied = yield* respond(
            hold.threadId,
            hold.projectId,
            hold.requestId,
            denialMessage("hold", hold.signature),
          );
          if (denied) yield* review.record(hold);
        }).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("auto-denying a held request failed", {
              threadId: hold.threadId,
              cause,
            }),
          ),
        ),
      { discard: true },
    );
  });
  yield* scheduler.register("permission-auto-deny", expireHolds);

  const askEveryTime = (projectId: ProjectId | null) =>
    SubscriptionRef.get(rules).pipe(
      Effect.map((current) =>
        [...new Set(current.map((rule) => rule.signature))].filter(
          (signature) => ruleFor(current, signature, projectId) === "ask",
        ),
      ),
    );
  yield* hiding.install({
    hidden: Effect.fn("PermissionPolicy.hidden")(
      function* (threadId) {
        if ((yield* modeOf(threadId)) === "here") return [];
        const shell = yield* threads.getThreadShell(threadId);
        return yield* askEveryTime(shell?.projectId ?? null);
      },
      Effect.orElseSucceed(() => []),
    ),
    unavailable: askEveryTime,
  });

  const setRules: PermissionPolicy["Service"]["setRules"] = Effect.fn("PermissionPolicy.setRules")(
    function* (changes) {
      const now = DateTime.formatIso(yield* DateTime.now);
      if (changes.some((change) => change.scope === "project" && change.projectId === undefined)) {
        return yield* new PermissionStorageError({
          operation: "save",
          cause: "A project rule needs a project.",
        });
      }
      yield* Effect.forEach(
        changes,
        (change) => {
          const projectId = change.scope === "project" ? (change.projectId ?? "") : "";
          const statement =
            change.value === null
              ? sql`
                DELETE FROM permission_rules
                WHERE scope = ${change.scope} AND project_id = ${projectId}
                  AND signature = ${change.signature}
              `
              : sql`
                INSERT INTO permission_rules (scope, project_id, signature, value, updated_at)
                VALUES (${change.scope}, ${projectId}, ${change.signature}, ${change.value}, ${now})
                ON CONFLICT (scope, project_id, signature)
                DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
              `;
          return Effect.asVoid(statement);
        },
        { discard: true },
      ).pipe(sql.withTransaction, Effect.mapError(storageError("save")));
      yield* SubscriptionRef.set(rules, yield* loadRules);
    },
  );

  const rerunBlocked = Effect.fnUntraced(function* (item: Item) {
    const current = yield* SubscriptionRef.get(rules);
    const byThread = new Map<ThreadId, { projectId: ProjectId | null; signatures: Set<string> }>();
    for (const denial of yield* review.denials(item.id).pipe(Effect.mapError(itemError))) {
      if (ruleFor(current, denial.signature, denial.projectId) !== "allow") continue;
      const entry = byThread.get(denial.threadId) ?? {
        projectId: denial.projectId,
        signatures: new Set(),
      };
      entry.signatures.add(denial.signature);
      byThread.set(denial.threadId, entry);
    }
    if (byThread.size === 0) {
      return yield* new ItemThreadError({ detail: "Allow a blocked request before re-running." });
    }
    yield* Effect.forEach(
      byThread,
      ([threadId, { projectId, signatures }]) =>
        Effect.gen(function* () {
          if (projectId === null) return;
          const names = [...signatures].map((signature) => `\`${signature}\``);
          yield* threads.sendToThread({
            projectId,
            commandId: CommandId.make(`permission-rerun:${yield* newId}`),
            threadId,
            messageId: MessageId.make(`permission-rerun:${yield* newId}`),
            text: `${names.join(", ")} ${names.length === 1 ? "is" : "are"} now allowed; continue.`,
            attachments: [],
            mode: "queue",
            createdBy: "user",
            creationSource: "server",
          });
        }).pipe(
          Effect.mapError(
            (cause) =>
              new ItemThreadError({
                detail: `Could not re-run a blocked thread: ${cause.message}`,
              }),
          ),
        ),
      { discard: true },
    );
    return yield* items.transition(
      item.id,
      {
        type: "complete",
        outcome: `Re-ran ${byThread.size} blocked ${byThread.size === 1 ? "thread" : "threads"}.`,
      },
      "user",
    );
  });

  const act: PermissionPolicy["Service"]["act"] = Effect.fn("PermissionPolicy.act")(
    function* (id, action) {
      yield* Effect.annotateCurrentSpan({ "item.id": id, "item.action": action.type });
      const { item } = yield* items.get(id);
      switch (action.type) {
        case "setPermissionRules":
          yield* setRules(action.changes).pipe(Effect.mapError(itemError));
          return item;
        case "rerunBlocked":
          return yield* rerunBlocked(item);
        case "alwaysAllow": {
          const signature =
            item.externalRef?.type === "runtime_request" ? item.externalRef.signature : undefined;
          if (signature === undefined) {
            return yield* new ItemThreadError({ detail: "This request has no rule to save." });
          }
          yield* setRules([{ scope: "global", signature, value: "allow" }]).pipe(
            Effect.mapError(itemError),
          );
          return yield* itemTasks.act(id, { type: "approve" });
        }
      }
    },
  );

  return PermissionPolicy.of({
    screen,
    rules: SubscriptionRef.changes(rules),
    setRules,
    act,
  });
});

export const layer = Layer.effect(PermissionPolicy, make);
