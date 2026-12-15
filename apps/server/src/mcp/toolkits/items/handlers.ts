import * as Effect from "effect/Effect";

import * as ItemService from "../../../items/ItemService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { ItemsToolkit } from "./tools.ts";

const storageUnavailable = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.catchTags({
      ItemStorageError: () => Effect.fail(unavailable()),
      ItemThreadError: () => Effect.fail(unavailable()),
    }),
  );

const callerThreadIds = McpInvocationContext.McpInvocationContext.pipe(
  Effect.map((scope) => (scope.thread === undefined ? [] : [scope.thread.threadId])),
);

export const layer = McpToolAccess.toLayer(ItemsToolkit, {
  item_create: McpToolAccess.writesWithCapability(({ title, need, kind, prune }) =>
    Effect.gen(function* () {
      const items = yield* ItemService.ItemService;
      const threadIds = yield* callerThreadIds;
      return yield* items.create(
        prune === undefined
          ? { kind: kind ?? "task", source: "agent", title, need, threadIds }
          : {
              kind: "decision",
              source: "agent",
              status: "needs_you",
              title,
              need,
              threadIds,
              externalRef: { type: "prune", entries: prune },
            },
        "agent",
      );
    }).pipe(storageUnavailable),
  ),
  item_escalate: McpToolAccess.actsAsCaller(({ title, need }) =>
    Effect.gen(function* () {
      const items = yield* ItemService.ItemService;
      const threadIds = yield* callerThreadIds;
      return yield* items.create(
        { kind: "decision", source: "agent", status: "needs_you", title, need, threadIds },
        "agent",
      );
    }).pipe(storageUnavailable),
  ),
  item_complete: McpToolAccess.writesWithCapability(({ id, outcome }) =>
    Effect.flatMap(ItemService.ItemService, (items) =>
      items.transition(id, { type: "complete", outcome }, "agent"),
    ).pipe(storageUnavailable),
  ),
  item_get: McpToolAccess.reads(({ id }) =>
    Effect.flatMap(ItemService.ItemService, (items) => items.get(id)).pipe(storageUnavailable),
  ),
  item_list: McpToolAccess.reads(({ statuses, limit }) =>
    Effect.flatMap(ItemService.ItemService, (items) =>
      items.list({ statuses, limit: limit ?? 50 }),
    ).pipe(
      Effect.map((list) => ({ items: list })),
      storageUnavailable,
    ),
  ),
});
