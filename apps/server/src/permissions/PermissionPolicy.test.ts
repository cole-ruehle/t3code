import { type PermissionRule, ProjectId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";

import { decide, ruleFor } from "./PermissionPolicy.ts";

it("decides by rule and mode as spec §7's table says", () => {
  const table = (["allow", "deny", "ask", null] as const).map((rule) => [
    rule,
    decide(rule, "here"),
    decide(rule, "away"),
  ]);
  expect(table).toEqual([
    ["allow", "approve", "approve"],
    ["deny", "deny", "deny"],
    ["ask", "prompt", "hidden"],
    [null, "prompt", "hold"],
  ]);
});

it("matches a project's rule before the global one", () => {
  const project = ProjectId.make("project-a");
  const rule = (scope: "global" | "project", value: PermissionRule["value"]): PermissionRule => ({
    scope,
    projectId: scope === "project" ? project : null,
    signature: "Bash(git push:*)",
    value,
    updatedAt: "2026-12-13T00:00:00.000Z",
  });
  const rules = [rule("global", "deny"), rule("project", "allow")];
  expect(ruleFor(rules, "Bash(git push:*)", project)).toBe("allow");
  expect(ruleFor(rules, "Bash(git push:*)", ProjectId.make("project-b"))).toBe("deny");
  expect(ruleFor(rules, "Bash(rm:*)", project)).toBeNull();
});
