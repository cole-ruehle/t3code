import * as Schema from "effect/Schema";

import { IsoDateTime, ProjectId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

/** A normalized request, such as `Bash(git push:*)`, `Edit(outside worktree)` or `mcp:slack.post`. */
export const PermissionSignature = TrimmedNonEmptyString.check(Schema.isMaxLength(200));
export type PermissionSignature = typeof PermissionSignature.Type;

export const PermissionValue = Schema.Literals(["allow", "ask", "deny"]);
export type PermissionValue = typeof PermissionValue.Type;

export const PermissionScope = Schema.Literals(["global", "project"]);
export type PermissionScope = typeof PermissionScope.Type;

/** What a provider names about a request beyond its kind and prompt, when it knows the tool. */
export const PermissionSubject = Schema.Struct({
  tool: Schema.String,
  path: Schema.optional(Schema.String),
  url: Schema.optional(Schema.String),
});
export type PermissionSubject = typeof PermissionSubject.Type;

export const PermissionRule = Schema.Struct({
  scope: PermissionScope,
  projectId: Schema.NullOr(ProjectId),
  signature: PermissionSignature,
  value: PermissionValue,
  updatedAt: IsoDateTime,
});
export type PermissionRule = typeof PermissionRule.Type;

/** Sets one rule; a null value removes it. Project rules name their project. */
export const PermissionRuleChange = Schema.Struct({
  scope: PermissionScope,
  projectId: Schema.optional(ProjectId),
  signature: PermissionSignature,
  value: Schema.NullOr(PermissionValue),
});
export type PermissionRuleChange = typeof PermissionRuleChange.Type;

export const PermissionRulesSubscribeInput = Schema.Struct({});
export const PermissionRulesSetInput = Schema.Struct({
  changes: Schema.Array(PermissionRuleChange),
});

/** One signature auto-denied while nobody had decided on it. */
export const PermissionReviewEntry = Schema.Struct({
  signature: PermissionSignature,
  count: Schema.Int,
  example: Schema.String,
  threads: Schema.Array(Schema.Struct({ threadId: ThreadId, title: Schema.String })),
  projectIds: Schema.Array(ProjectId),
});
export type PermissionReviewEntry = typeof PermissionReviewEntry.Type;

export const PermissionReview = Schema.Struct({ entries: Schema.Array(PermissionReviewEntry) });
export type PermissionReview = typeof PermissionReview.Type;

export class PermissionStorageError extends Schema.TaggedError<PermissionStorageError>()(
  "PermissionStorageError",
  { operation: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not ${this.operation} permission rules.`;
  }
}
