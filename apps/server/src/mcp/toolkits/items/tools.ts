import {
  Item,
  ItemDetail,
  ItemId,
  ItemKind,
  ItemNotFoundError,
  ItemPruneEntry,
  ItemStatus,
  ItemSummary,
  ItemTransitionError,
  OrchestratorMcpFailure,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as ItemService from "../../../items/ItemService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: Schema.Union([OrchestratorMcpFailure, ItemNotFoundError, ItemTransitionError]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ItemService.ItemService,
  ],
};

const Title = TrimmedNonEmptyString.check(Schema.isMaxLength(80)).annotate({
  description: "At most 80 characters.",
});
const Need = Schema.String.annotate({
  description: "1-2 sentences: what is asked, and what a complete answer must contain.",
});

const ItemCreateTool = Tool.make("item_create", {
  ...shared,
  description:
    "Add an Item to the user's Home: a follow-up piece of work or a reply to draft, separate from this thread's task. It links to this thread.",
  parameters: Schema.Struct({
    title: Title,
    need: Schema.optional(Need),
    kind: Schema.optional(ItemKind.annotate({ description: "Default: task." })),
    prune: Schema.optional(
      Schema.Array(ItemPruneEntry).annotate({
        description:
          "Library entries to delete if the user approves; they can uncheck some. Makes a decision Item.",
      }),
    ),
  }),
  success: Item,
})
  .annotate(Tool.Title, "Create item")
  .annotate(Tool.Destructive, false);

const ItemEscalateTool = Tool.make("item_escalate", {
  ...shared,
  description:
    "Ask the user for a decision only they can make: an approval, a choice between options, or facts you cannot find. Creates a decision Item on their Home linked to this thread. End your turn after calling it, and do not call it for progress updates or questions you can answer yourself.",
  parameters: Schema.Struct({ title: Title, need: Need }),
  success: Item,
})
  .annotate(Tool.Title, "Escalate to the user")
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

const ItemCompleteTool = Tool.make("item_complete", {
  ...shared,
  description: "Mark an Item done with its outcome.",
  parameters: Schema.Struct({
    id: ItemId,
    outcome: Schema.String.annotate({
      description: "1-3 sentences: what happened, with links to the PR, message or file.",
    }),
  }),
  success: Item,
})
  .annotate(Tool.Title, "Complete item")
  .annotate(Tool.Destructive, false);

const ItemGetTool = Tool.make("item_get", {
  ...shared,
  description: "Read an Item with its draft and timeline.",
  parameters: Schema.Struct({ id: ItemId }),
  success: ItemDetail,
})
  .annotate(Tool.Title, "Get item")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const ItemListTool = Tool.make("item_list", {
  ...shared,
  description: "List the user's Items, most recently changed first.",
  parameters: Schema.Struct({
    statuses: Schema.optional(
      Schema.Array(ItemStatus).annotate({ description: "Default: every status." }),
    ),
    limit: Schema.optional(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 200 }))),
  }),
  success: Schema.Struct({ items: Schema.Array(ItemSummary) }),
})
  .annotate(Tool.Title, "List items")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

export const ItemsToolkit = Toolkit.make(
  ItemCreateTool,
  ItemEscalateTool,
  ItemCompleteTool,
  ItemGetTool,
  ItemListTool,
);
