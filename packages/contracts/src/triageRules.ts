import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const TriageRuleId = TrimmedNonEmptyString.pipe(Schema.brand("TriageRuleId"));
export type TriageRuleId = typeof TriageRuleId.Type;

/** Which source's messages a rule steers. */
export const TriageRuleScope = Schema.Literals(["slack", "email", "all"]);
export type TriageRuleScope = typeof TriageRuleScope.Type;

const TriageRuleText = TrimmedNonEmptyString.check(Schema.isMaxLength(1000));

/** My own instruction to triage, in plain words; enabled rules go into the prompt in order. */
export const TriageRule = Schema.Struct({
  id: TriageRuleId,
  text: TriageRuleText,
  scope: TriageRuleScope,
  enabled: Schema.Boolean,
  position: Schema.Int,
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type TriageRule = typeof TriageRule.Type;

export const TriageRulesListInput = Schema.Struct({});

/** Without an id, adds a rule at the end; with one, updates that rule. */
export const TriageRuleSaveInput = Schema.Struct({
  id: Schema.optional(TriageRuleId),
  text: TriageRuleText,
  scope: TriageRuleScope,
  enabled: Schema.Boolean,
});
export type TriageRuleSaveInput = typeof TriageRuleSaveInput.Type;

export const TriageRuleRemoveInput = Schema.Struct({ id: TriageRuleId });

export class TriageRuleNotFoundError extends Schema.TaggedError<TriageRuleNotFoundError>()(
  "TriageRuleNotFoundError",
  { id: TriageRuleId },
) {
  override get message(): string {
    return "The triage rule no longer exists.";
  }
}

export class TriageRuleStorageError extends Schema.TaggedError<TriageRuleStorageError>()(
  "TriageRuleStorageError",
  { operation: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    return `Could not ${this.operation} triage rules.`;
  }
}

export const TriageRuleError = Schema.Union([TriageRuleNotFoundError, TriageRuleStorageError]);
export type TriageRuleError = typeof TriageRuleError.Type;
