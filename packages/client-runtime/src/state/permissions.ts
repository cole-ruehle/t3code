import {
  type PermissionReviewEntry,
  type PermissionRule,
  type PermissionRuleChange,
  type PermissionValue,
  WS_METHODS,
} from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** An environment's permission rules, live, and the command that changes them. */
export function createPermissionEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    permissionRules: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:permissions:rules",
      tag: WS_METHODS.permissionsSubscribeRules,
    }),
    setPermissionRules: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:permissions:set-rules",
      tag: WS_METHODS.permissionsSetRules,
    }),
  };
}

/** A rule's value, or Allow scoped to the projects that asked. */
export type PermissionChoice = PermissionValue | "allow_project";

/** What a Permission review offers for an entry; project scope needs a project that asked. */
export function permissionReviewChoices(
  entry: PermissionReviewEntry,
): ReadonlyArray<PermissionChoice> {
  return entry.projectIds.length === 0
    ? ["allow", "ask", "deny"]
    : ["allow", "allow_project", "ask", "deny"];
}

/** The rule already saved for a reviewed signature, as the picker shows it. */
export function savedPermissionChoice(
  rules: ReadonlyArray<PermissionRule>,
  entry: PermissionReviewEntry,
): PermissionChoice | null {
  const projectAllowed =
    entry.projectIds.length > 0 &&
    entry.projectIds.every((projectId) =>
      rules.some(
        (rule) =>
          rule.projectId === projectId &&
          rule.signature === entry.signature &&
          rule.value === "allow",
      ),
    );
  if (projectAllowed) return "allow_project";
  return (
    rules.find((rule) => rule.scope === "global" && rule.signature === entry.signature)?.value ??
    null
  );
}

export function permissionChoiceChanges(
  entry: PermissionReviewEntry,
  choice: PermissionChoice,
): Array<PermissionRuleChange> {
  return choice === "allow_project"
    ? entry.projectIds.map((projectId) => ({
        scope: "project",
        projectId,
        signature: entry.signature,
        value: "allow",
      }))
    : [{ scope: "global", signature: entry.signature, value: choice }];
}
