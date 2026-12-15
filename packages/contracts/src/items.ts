import * as Schema from "effect/Schema";

import {
  ForwardCompatibleArray,
  IsoDateTime,
  ProjectId,
  RuntimeRequestId,
  ThreadId,
  TrimmedNonEmptyString,
} from "./baseSchemas.ts";
import { ModelSelection } from "./modelSelection.ts";
import { OrchestrationV2UserInputQuestion } from "./orchestrationV2.ts";
import { PermissionRuleChange, PermissionSignature } from "./permissions.ts";
import { ProviderUserInputAnswers } from "./providerPolicy.ts";

export const ItemId = TrimmedNonEmptyString.pipe(Schema.brand("ItemId"));
export type ItemId = typeof ItemId.Type;

export const ItemSource = Schema.Literals([
  "me",
  "slack",
  "email",
  "schedule",
  "workflow",
  "agent",
]);
export type ItemSource = typeof ItemSource.Type;

export const ItemKind = Schema.Literals([
  "reply",
  "invite",
  "task",
  "decision",
  "permission_review",
  "failed",
  "digest",
]);
export type ItemKind = typeof ItemKind.Type;

export const ItemStatus = Schema.Literals([
  "triaging",
  "working",
  "needs_you",
  "snoozed",
  "dismissed",
  "dropped",
  "done",
]);
export type ItemStatus = typeof ItemStatus.Type;

export const InvitePartstat = Schema.Literals([
  "NEEDS-ACTION",
  "ACCEPTED",
  "TENTATIVE",
  "DECLINED",
]);
export type InvitePartstat = typeof InvitePartstat.Type;

/** What lists need of a meeting invite: Home's Coming up reads the time and my answer. */
export const ItemInvite = Schema.Struct({
  uid: Schema.String,
  start: IsoDateTime,
  end: IsoDateTime,
  partstat: InvitePartstat,
  cancelled: Schema.optional(Schema.Boolean),
});
export type ItemInvite = typeof ItemInvite.Type;

export const ItemPruneEntry = Schema.Struct({
  id: TrimmedNonEmptyString.annotate({ description: "A memory or reference id." }),
  title: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  reason: Schema.String.check(Schema.isMaxLength(300)).annotate({
    description: "Why it should go, such as stale, unused, or contradicted by a newer memory.",
  }),
});
export type ItemPruneEntry = typeof ItemPruneEntry.Type;

export const ItemExternalRef = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("slack"),
    teamId: Schema.String,
    channel: Schema.String,
    ts: Schema.String,
    threadTs: Schema.optional(Schema.String),
    permalink: Schema.optional(Schema.String),
    /** My reply, while it can still be undone and after. */
    sent: Schema.optional(
      Schema.Struct({
        ts: Schema.String,
        at: IsoDateTime,
        permalink: Schema.optional(Schema.String),
      }),
    ),
  }),
  Schema.Struct({
    type: Schema.Literal("email"),
    account: Schema.String,
    threadId: Schema.String,
    messageId: Schema.optional(Schema.String),
    draftId: Schema.optional(Schema.String),
    invite: Schema.optional(ItemInvite),
  }),
  /** A decision Item's provider request, with what the panel shows of it. */
  Schema.Struct({
    type: Schema.Literal("runtime_request"),
    threadId: ThreadId,
    requestId: RuntimeRequestId,
    requestKind: Schema.String,
    tool: Schema.optional(Schema.String),
    detail: Schema.optional(Schema.String),
    questions: Schema.optional(Schema.Array(OrchestrationV2UserInputQuestion)),
    /** The permission rule "Always allow" writes. */
    signature: Schema.optional(PermissionSignature),
  }),
  /** A decision to delete library entries; approving removes the ones still checked. */
  Schema.Struct({
    type: Schema.Literal("prune"),
    entries: Schema.Array(ItemPruneEntry),
  }),
]);
export type ItemExternalRef = typeof ItemExternalRef.Type;

/** A memory or reference the drafter was given, with enough to show it without a lookup. */
export const ItemProvenance = Schema.Struct({
  kind: Schema.Literals(["memory", "reference"]),
  id: Schema.String,
  title: Schema.String,
  /** The memory's text, or the reference's gist and matching line. */
  detail: Schema.String,
  link: Schema.NullOr(Schema.String),
});
export type ItemProvenance = typeof ItemProvenance.Type;

export const ItemDraft = Schema.Struct({
  text: Schema.String,
  attachments: Schema.Array(Schema.String),
  provenance: Schema.Array(ItemProvenance),
  /** The agent's last proposal, which sending compares with what I actually send. */
  proposed: Schema.optional(Schema.String),
  revision: Schema.Int,
});
export type ItemDraft = typeof ItemDraft.Type;

/** Why a run left its Item needing me: it failed, or it ended without reporting an outcome. */
export const ItemFlag = Schema.Literals(["failed", "no_outcome"]);
export type ItemFlag = typeof ItemFlag.Type;

const ItemTitle = TrimmedNonEmptyString.check(Schema.isMaxLength(80));

const itemSummaryFields = {
  id: ItemId,
  kind: ItemKind,
  source: ItemSource,
  status: ItemStatus,
  title: ItemTitle,
  need: Schema.NullOr(Schema.String),
  outcome: Schema.NullOr(Schema.String),
  flag: Schema.NullOr(ItemFlag),
  externalRef: Schema.NullOr(ItemExternalRef),
  /** The first is the primary thread. */
  threadIds: Schema.Array(ThreadId),
  projectId: Schema.NullOr(ProjectId),
  snoozedUntil: Schema.NullOr(IsoDateTime),
  seenAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
};

/** What lists carry: never the draft body. */
export const ItemSummary = Schema.Struct({ ...itemSummaryFields, hasDraft: Schema.Boolean });
export type ItemSummary = typeof ItemSummary.Type;

export const Item = Schema.Struct({ ...itemSummaryFields, draft: Schema.NullOr(ItemDraft) });
export type Item = typeof Item.Type;

export const ItemActor = Schema.Literals(["user", "agent", "system"]);
export type ItemActor = typeof ItemActor.Type;

export const ItemEvent = Schema.Struct({
  action: Schema.String,
  actor: ItemActor,
  fromStatus: Schema.NullOr(ItemStatus),
  toStatus: ItemStatus,
  at: IsoDateTime,
  /** What a model was asked and answered, for steps like triage and drafting. */
  detail: Schema.optional(Schema.NullOr(Schema.String)),
});
export type ItemEvent = typeof ItemEvent.Type;

export const ItemDetail = Schema.Struct({ item: Item, events: Schema.Array(ItemEvent) });
export type ItemDetail = typeof ItemDetail.Type;

export const ItemSubscribeInput = Schema.Struct({});

export const ItemStreamEvent = Schema.Union([
  Schema.Struct({ type: Schema.Literal("snapshot"), items: ForwardCompatibleArray(ItemSummary) }),
  Schema.Struct({ type: Schema.Literal("upserted"), item: ItemSummary }),
]);
export type ItemStreamEvent = typeof ItemStreamEvent.Type;

export const ItemGetInput = Schema.Struct({ id: ItemId });

export const ItemCreateInput = Schema.Struct({
  kind: ItemKind,
  source: ItemSource,
  title: ItemTitle,
  /** Producers that already know the Item needs work or a person skip triage. */
  status: Schema.optional(Schema.Literals(["triaging", "working", "needs_you"])),
  need: Schema.optional(Schema.String),
  externalRef: Schema.optional(ItemExternalRef),
  draft: Schema.optional(ItemDraft),
  threadIds: Schema.optional(Schema.Array(ThreadId)),
  projectId: Schema.optional(ProjectId),
  /** With `kind: "task"`, starts an agent on this in `projectId` and links its thread. */
  prompt: Schema.optional(TrimmedNonEmptyString),
  /** The task's model; the project's default when absent. */
  modelSelection: Schema.optional(ModelSelection),
});
export type ItemCreateInput = typeof ItemCreateInput.Type;

const InviteNote = Schema.String.check(Schema.isMaxLength(2000));

export const ItemAction = Schema.Union([
  Schema.Struct({
    type: Schema.Literal("snooze"),
    until: IsoDateTime.check(
      Schema.makeFilter((value) => !Number.isNaN(Date.parse(value)) || "Expected an ISO date."),
    ),
  }),
  Schema.Struct({ type: Schema.Literal("unsnooze") }),
  Schema.Struct({ type: Schema.Literal("dismiss") }),
  Schema.Struct({ type: Schema.Literal("restore") }),
  Schema.Struct({ type: Schema.Literal("reopen") }),
  Schema.Struct({ type: Schema.Literal("complete"), outcome: Schema.optional(Schema.String) }),
  /** Replaces the draft text; the status stays as it is. */
  Schema.Struct({ type: Schema.Literal("editDraft"), text: Schema.String }),
  /** Decision Items answer their provider request the way the thread would. */
  /** A prune decision removes only `ids` when given. */
  Schema.Struct({
    type: Schema.Literal("approve"),
    ids: Schema.optional(Schema.Array(TrimmedNonEmptyString)),
  }),
  Schema.Struct({ type: Schema.Literal("deny") }),
  Schema.Struct({ type: Schema.Literal("answer"), answers: ProviderUserInputAnswers }),
  /** Sends a failed task's thread another turn. */
  Schema.Struct({ type: Schema.Literal("retry") }),
  /** Writes a rule allowing the decision's request everywhere, then approves it. */
  Schema.Struct({ type: Schema.Literal("alwaysAllow") }),
  /** Permission reviews save rules for what they list. */
  Schema.Struct({
    type: Schema.Literal("setPermissionRules"),
    changes: Schema.Array(PermissionRuleChange),
  }),
  /** Tells each thread a permission review lists that its newly allowed requests may run. */
  Schema.Struct({ type: Schema.Literal("rerunBlocked") }),
  /** Posts a reply Item's draft as me; never automatic. */
  Schema.Struct({ type: Schema.Literal("send") }),
  /** Deletes the sent reply within `ITEM_UNDO_SEND_MS` and brings the draft back. */
  Schema.Struct({ type: Schema.Literal("undoSend") }),
  /** Regenerates the draft in place, following a one-line instruction. */
  Schema.Struct({
    type: Schema.Literal("redraft"),
    instruction: Schema.String.check(Schema.isMaxLength(500)),
  }),
  /** Invite answers go to the organizer as an iCalendar reply, with my optional note. */
  Schema.Struct({ type: Schema.Literal("accept"), note: Schema.optional(InviteNote) }),
  Schema.Struct({ type: Schema.Literal("tentative"), note: Schema.optional(InviteNote) }),
  Schema.Struct({ type: Schema.Literal("decline"), note: Schema.optional(InviteNote) }),
  Schema.Struct({
    type: Schema.Literal("proposeTime"),
    start: IsoDateTime,
    end: IsoDateTime,
    note: Schema.optional(InviteNote),
  }),
  /** Files a task Item for prep notes on the meeting; it waits for me to start it. */
  Schema.Struct({ type: Schema.Literal("draftPrepNotes") }),
  /** Saves the Item's Slack or email thread to the library as a reference. */
  Schema.Struct({ type: Schema.Literal("saveToLibrary") }),
]);
export type ItemAction = typeof ItemAction.Type;

/** Actions that reach a thread rather than move status directly. */
export type ItemThreadAction = Extract<
  ItemAction,
  { readonly type: "approve" | "deny" | "answer" | "retry" }
>;

/** Actions that go through the permission rules ledger. */
export type ItemPermissionAction = Extract<
  ItemAction,
  { readonly type: "alwaysAllow" | "setPermissionRules" | "rerunBlocked" }
>;

/** Actions that reach the source a reply Item answers. */
export type ItemReplyAction = Extract<
  ItemAction,
  { readonly type: "send" | "undoSend" | "redraft" }
>;

/** Actions that answer a meeting invite or act on it. */
export type ItemInviteAction = Extract<
  ItemAction,
  { readonly type: "accept" | "tentative" | "decline" | "proposeTime" | "draftPrepNotes" }
>;

export const ITEM_UNDO_SEND_MS = 30_000;

/** Client actions that move status, plus the ones only producers (triage, run outcomes) take. */
export type ItemTransition =
  | Exclude<
      ItemAction["type"],
      | "editDraft"
      | "redraft"
      | "saveToLibrary"
      | ItemThreadAction["type"]
      | ItemPermissionAction["type"]
      | ItemInviteAction["type"]
    >
  | "start"
  | "drop"
  | "needs_you"
  | "resume"
  | "respond"
  | "reschedule"
  | "cancel";

export const ITEM_TRANSITIONS: Record<ItemTransition, Partial<Record<ItemStatus, ItemStatus>>> = {
  start: { triaging: "working" },
  drop: { triaging: "dropped" },
  // needs_you again only restates why, as when a run fails while a decision is open.
  needs_you: { working: "needs_you", needs_you: "needs_you" },
  resume: { needs_you: "working" },
  complete: { working: "done", needs_you: "done" },
  reopen: { done: "working" },
  snooze: { needs_you: "snoozed" },
  unsnooze: { snoozed: "needs_you" },
  dismiss: { needs_you: "dismissed" },
  restore: { dismissed: "needs_you", dropped: "needs_you" },
  send: { needs_you: "done" },
  undoSend: { done: "needs_you" },
  // An invite can be answered again, and the organizer can move or cancel it after I answered.
  respond: { needs_you: "done", snoozed: "done", done: "done" },
  reschedule: {
    needs_you: "needs_you",
    snoozed: "needs_you",
    dismissed: "needs_you",
    done: "needs_you",
  },
  cancel: { needs_you: "done", snoozed: "done", dismissed: "done", done: "done" },
};

export const ItemActInput = Schema.Struct({ id: ItemId, action: ItemAction });
export type ItemActInput = typeof ItemActInput.Type;

export class ItemNotFoundError extends Schema.TaggedError<ItemNotFoundError>()(
  "ItemNotFoundError",
  { id: ItemId },
) {
  override get message(): string {
    return `Item ${this.id} was not found.`;
  }
}

export class ItemTransitionError extends Schema.TaggedError<ItemTransitionError>()(
  "ItemTransitionError",
  { from: ItemStatus, action: Schema.String },
) {
  override get message(): string {
    return `An Item that is ${this.from} cannot ${this.action}.`;
  }
}

export class ItemStorageError extends Schema.TaggedError<ItemStorageError>()("ItemStorageError", {
  operation: Schema.String,
  cause: Schema.Defect(),
}) {
  override get message(): string {
    return `Could not ${this.operation} Items.`;
  }
}

/** A task's thread could not be started, or a decision could not reach it. */
export class ItemThreadError extends Schema.TaggedError<ItemThreadError>()("ItemThreadError", {
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export const ItemError = Schema.Union([
  ItemNotFoundError,
  ItemTransitionError,
  ItemStorageError,
  ItemThreadError,
]);
export type ItemError = typeof ItemError.Type;
