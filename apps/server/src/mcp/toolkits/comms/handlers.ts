import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as EmailReplies from "../../../comms/email/EmailReplies.ts";
import * as ItemIntake from "../../../comms/ItemIntake.ts";
import * as SlackReplies from "../../../comms/slack/SlackReplies.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { CommsToolkit } from "./tools.ts";

// These details name only the Item's or connection's state, never the conversation.
const invalid = (error: { readonly detail: string }) =>
  Effect.fail(new OrchestratorMcpFailure({ code: "invalid_request", message: error.detail }));

export const layer = McpToolAccess.toLayer(CommsToolkit, {
  slack_thread_read: McpToolAccess.reads(({ itemId }) =>
    Effect.flatMap(SlackReplies.SlackReplies, (replies) => replies.threadContext(itemId)).pipe(
      Effect.catchTags({
        ItemStorageError: () => Effect.fail(unavailable()),
        ItemThreadError: invalid,
        SlackError: invalid,
      }),
    ),
  ),
  email_thread_read: McpToolAccess.reads(({ itemId }) =>
    Effect.flatMap(EmailReplies.EmailReplies, (replies) => replies.threadContext(itemId)).pipe(
      Effect.catchTags({
        ItemStorageError: () => Effect.fail(unavailable()),
        ItemThreadError: invalid,
        EmailError: invalid,
      }),
    ),
  ),
  propose_draft: McpToolAccess.writesWithCapability(({ itemId, text }) =>
    Effect.flatMap(ItemIntake.ItemIntake, (intake) =>
      intake.proposeDraft(itemId, text, "agent"),
    ).pipe(
      Effect.catchTags({
        ItemStorageError: () => Effect.fail(unavailable()),
        ItemThreadError: invalid,
      }),
    ),
  ),
});
