import { expect, it } from "@effect/vitest";

import { claudeToolPattern, requestSignature, type SignatureRequest } from "./signature.ts";

const ROOT = "/repo/.t3/worktrees/feature";

// Request shapes as each adapter builds them: Claude names the tool, Codex and ACP only the kind.
const CASES: ReadonlyArray<readonly [string, SignatureRequest, string]> = [
  [
    "claude bash",
    { requestKind: "command", prompt: "git push origin main", subject: { tool: "Bash" } },
    "Bash(git push:*)",
  ],
  [
    "claude bash with a file argument",
    { requestKind: "command", prompt: "cat package.json", subject: { tool: "Bash" } },
    "Bash(cat:*)",
  ],
  [
    "claude edit in the worktree",
    {
      requestKind: "file-change",
      prompt: "Claude wants to edit src/index.ts",
      subject: { tool: "Edit", path: `${ROOT}/src/index.ts` },
    },
    "Edit",
  ],
  [
    "claude write outside the worktree",
    { requestKind: "file-change", subject: { tool: "Write", path: "/Users/me/.zshrc" } },
    "Edit(outside worktree)",
  ],
  [
    "claude web fetch",
    {
      requestKind: "file-read",
      subject: { tool: "WebFetch", url: "https://docs.stripe.com/api/charges" },
    },
    "WebFetch(domain:docs.stripe.com)",
  ],
  [
    "claude mcp tool",
    { requestKind: "command", subject: { tool: "mcp__slack__chat_postMessage" } },
    "mcp:slack.chat_postMessage",
  ],
  [
    "codex wrapped command",
    {
      requestKind: "command",
      prompt: `/bin/bash -lc 'rm -rf ./node_modules'\ncwd ${ROOT}`,
    },
    "Bash(rm -rf:*)",
  ],
  [
    "codex file change with a path outside",
    { requestKind: "file-change", prompt: `update ${ROOT}/a.ts -> ${ROOT}/b.ts\nwrite /tmp` },
    "Edit(outside worktree)",
  ],
  [
    "codex file change inside",
    { requestKind: "file-change", prompt: `add ${ROOT}/new.ts` },
    "Edit",
  ],
  [
    "codex mcp elicitation",
    { requestKind: "mcp-elicitation", prompt: "Allow?", appName: "linear" },
    "mcp:linear",
  ],
  ["codex permissions", { requestKind: "permission", prompt: "network" }, "Permission"],
  ["acp command", { requestKind: "command", prompt: "npm test -- --watch" }, "Bash(npm test:*)"],
  ["acp relative edit", { requestKind: "file-change", prompt: "src/a.ts\nsrc/b.ts" }, "Edit"],
  [
    "acp read outside",
    { requestKind: "file-read", prompt: "Read /etc/hosts" },
    "Read(outside worktree)",
  ],
  [
    "acp relative escape",
    { requestKind: "file-change", prompt: "../other/a.ts" },
    "Edit(outside worktree)",
  ],
];

it.each(CASES)("normalizes %s", (_name, request, signature) => {
  expect(requestSignature(request, ROOT)).toBe(signature);
});

it("turns signatures into Claude rules, leaving out what Claude cannot express", () => {
  expect(claudeToolPattern("Bash(git push:*)")).toBe("Bash(git push:*)");
  expect(claudeToolPattern("WebFetch(domain:docs.stripe.com)")).toBe(
    "WebFetch(domain:docs.stripe.com)",
  );
  expect(claudeToolPattern("mcp:slack.chat_postMessage")).toBe("mcp__slack__chat_postMessage");
  expect(claudeToolPattern("mcp:linear")).toBe("mcp__linear");
  expect(claudeToolPattern("Edit(outside worktree)")).toBeNull();
});
