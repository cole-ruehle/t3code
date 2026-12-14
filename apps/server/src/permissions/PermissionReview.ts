import {
  type Item,
  type ItemError,
  ItemId,
  type PermissionReview as PermissionReviewResult,
  type PermissionReviewEntry,
  PermissionStorageError,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlSchema from "effect/sql/SqlSchema";

import * as HandledDatabase from "../handled/HandledDatabase.ts";
import * as ItemService from "../items/ItemService.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";

export interface Denial {
  readonly signature: string;
  readonly threadId: ThreadId;
  readonly projectId: ProjectId | null;
  readonly example: string;
}

const DenialRow = Schema.Struct({
  signature: Schema.String,
  threadId: ThreadId,
  projectId: Schema.NullOr(ProjectId),
  example: Schema.String,
});

const NEED_LIMIT = 300;

/** Each signature once, most hit first, with the threads and projects that hit it. */
export const aggregateDenials = (
  denials: ReadonlyArray<Denial>,
): Array<Omit<PermissionReviewEntry, "threads"> & { readonly threadIds: Array<ThreadId> }> => {
  const bySignature = new Map<
    string,
    { count: number; example: string; threadIds: Set<ThreadId>; projectIds: Set<ProjectId> }
  >();
  for (const denial of denials) {
    const entry = bySignature.get(denial.signature) ?? {
      count: 0,
      example: denial.example,
      threadIds: new Set(),
      projectIds: new Set(),
    };
    entry.count += 1;
    entry.threadIds.add(denial.threadId);
    if (denial.projectId !== null) entry.projectIds.add(denial.projectId);
    bySignature.set(denial.signature, entry);
  }
  return [...bySignature]
    .map(([signature, entry]) => ({
      signature,
      count: entry.count,
      example: entry.example,
      threadIds: [...entry.threadIds],
      projectIds: [...entry.projectIds],
    }))
    .toSorted((a, b) => b.count - a.count || a.signature.localeCompare(b.signature));
};

const needFor = (signatures: ReadonlyArray<string>) => {
  const text = `Blocked while you were away: ${signatures.join(", ")}`;
  return text.length <= NEED_LIMIT ? text : `${text.slice(0, NEED_LIMIT - 1).trimEnd()}…`;
};

const isOpenReview = (item: Pick<Item, "kind" | "status">) =>
  item.kind === "permission_review" && (item.status === "needs_you" || item.status === "snoozed");

/** Collects auto-denied requests nobody had a rule for into one open Permission review Item. */
export class PermissionReview extends Context.Service<
  PermissionReview,
  {
    readonly record: (denial: Denial) => Effect.Effect<void, ItemError | PermissionStorageError>;
    readonly denials: (
      itemId: ItemId,
    ) => Effect.Effect<ReadonlyArray<Denial>, PermissionStorageError>;
    readonly review: (
      itemId: ItemId,
    ) => Effect.Effect<PermissionReviewResult, PermissionStorageError>;
  }
>()("t3/permissions/PermissionReview") {}

const storageError = (operation: string) => (cause: unknown) =>
  new PermissionStorageError({ operation, cause });

const make = Effect.gen(function* () {
  const { sql } = yield* HandledDatabase.HandledDatabase;
  const items = yield* ItemService.ItemService;
  const threads = yield* ThreadManagement.ThreadManagementService;
  // Two denials at once would otherwise each open a review.
  const writer = yield* Semaphore.make(1);

  const findDenials = SqlSchema.findAll({
    Request: ItemId,
    Result: DenialRow,
    execute: (itemId) => sql`
      SELECT signature, thread_id AS "threadId", project_id AS "projectId", example
      FROM permission_denials WHERE item_id = ${itemId} ORDER BY id DESC
    `,
  });

  const denials: PermissionReview["Service"]["denials"] = (itemId) =>
    findDenials(itemId).pipe(Effect.mapError(storageError("read")));

  const openReview = Effect.gen(function* () {
    const open = (yield* items.list({ statuses: ["needs_you", "snoozed"], limit: 500 })).find(
      isOpenReview,
    );
    if (open !== undefined) return ItemId.make(open.id);
    const created = yield* items.create(
      {
        kind: "permission_review",
        source: "agent",
        status: "needs_you",
        title: "Permission review",
      },
      "system",
    );
    return created.id;
  });

  const record: PermissionReview["Service"]["record"] = Effect.fn("PermissionReview.record")(
    function* (denial) {
      yield* writer.withPermits(1)(
        Effect.gen(function* () {
          const itemId = yield* openReview;
          const now = DateTime.formatIso(yield* DateTime.now);
          yield* sql`
            INSERT INTO permission_denials (signature, thread_id, project_id, item_id, example, created_at)
            VALUES (${denial.signature}, ${denial.threadId}, ${denial.projectId}, ${itemId},
              ${denial.example}, ${now})
          `.pipe(Effect.mapError(storageError("record a denial for")));
          const signatures = aggregateDenials(yield* denials(itemId)).map(
            (entry) => entry.signature,
          );
          // A snoozed review keeps collecting and wakes on its own time.
          yield* items
            .transition(itemId, { type: "needs_you", need: needFor(signatures) }, "system")
            .pipe(Effect.catchTags({ ItemTransitionError: () => Effect.void }));
        }),
      );
    },
  );

  const review: PermissionReview["Service"]["review"] = Effect.fn("PermissionReview.review")(
    function* (itemId) {
      const entries = aggregateDenials(yield* denials(itemId));
      const titles = yield* threads
        .getThreadTitles([...new Set(entries.flatMap((entry) => entry.threadIds))])
        .pipe(Effect.orElseSucceed((): Record<ThreadId, string> => ({})));
      return {
        entries: entries.map(({ threadIds, ...entry }) => ({
          ...entry,
          threads: threadIds.map((threadId) => ({ threadId, title: titles[threadId] ?? "" })),
        })),
      };
    },
  );

  return PermissionReview.of({ record, denials, review });
});

export const layer = Layer.effect(PermissionReview, make);
