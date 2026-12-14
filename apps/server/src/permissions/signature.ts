import type { PermissionSubject } from "@t3tools/contracts";

/** The parts of an approval request every provider fills, plus the subject some add. */
export interface SignatureRequest {
  readonly requestKind: string;
  readonly prompt?: string | undefined;
  readonly appName?: string | undefined;
  readonly subject?: PermissionSubject | undefined;
}

const EDIT_TOOLS = new Set(["Edit", "Write", "MultiEdit", "NotebookEdit"]);
const OUTSIDE = "(outside worktree)";
// Codex wraps commands as `/bin/bash -lc '<command>'`.
const SHELL_WRAPPER = /^(?:\S*\/)?(?:ba|z|da)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/;
// A subcommand or flag (`push`, `-rf`), not an argument such as a path or a file name.
const SECOND_WORD = /^-{0,2}[A-Za-z][\w-]*$/;

const firstLine = (text: string | undefined) => text?.trim().split("\n")[0]?.trim() ?? "";

const shellCommand = (text: string | undefined) => {
  const line = firstLine(text);
  return line.match(SHELL_WRAPPER)?.[2]?.trim() ?? line;
};

const bashSignature = (command: string) => {
  const [first, second] = command.split(/\s+/);
  if (!first) return "Bash";
  return `Bash(${second !== undefined && SECOND_WORD.test(second) ? `${first} ${second}` : first}:*)`;
};

const isAbsolute = (path: string) => path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);

/** Relative paths resolve against the worktree, so only `..` escapes it. */
const isOutside = (path: string, root: string | null) => {
  const normalized = path.replaceAll("\\", "/");
  if (!isAbsolute(normalized)) return normalized === ".." || normalized.startsWith("../");
  if (root === null) return false;
  const base = root.replaceAll("\\", "/").replace(/\/+$/, "");
  return normalized !== base && !normalized.startsWith(`${base}/`);
};

const pathSignature = (tool: string, paths: ReadonlyArray<string>, root: string | null) =>
  paths.some((path) => isOutside(path, root)) ? `${tool}${OUTSIDE}` : tool;

// Codex lists `update <path> -> <moved>` and `write <grant root>`; ACP lists bare paths.
const promptPaths = (prompt: string | undefined) =>
  (prompt ?? "")
    .split("\n")
    .map((line) =>
      line
        .trim()
        .replace(/^(?:add|update|delete|write|read|move|Read)\s+/, "")
        .replace(/\s+->\s+.*$/, ""),
    )
    .filter((line) => line.length > 0);

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
};

const mcpSignature = (nativeName: string) => {
  const [, server, ...tool] = nativeName.split("__");
  return tool.length === 0 ? `mcp:${server}` : `mcp:${server}.${tool.join("__")}`;
};

const subjectSignature = (
  subject: PermissionSubject,
  prompt: string | undefined,
  root: string | null,
) => {
  const { tool } = subject;
  if (tool === "Bash") return bashSignature(shellCommand(prompt));
  if (tool.startsWith("mcp__")) return mcpSignature(tool);
  if (tool === "WebFetch") {
    const host = subject.url === undefined ? null : hostOf(subject.url);
    return host === null ? "WebFetch" : `WebFetch(domain:${host})`;
  }
  const paths = subject.path === undefined ? [] : [subject.path];
  if (EDIT_TOOLS.has(tool)) return pathSignature("Edit", paths, root);
  if (tool === "Read") return pathSignature("Read", paths, root);
  return tool;
};

/** One signature for the same action from any provider, matched against permission rules. */
export const requestSignature = (request: SignatureRequest, root: string | null): string => {
  if (request.subject !== undefined) {
    return subjectSignature(request.subject, request.prompt, root);
  }
  switch (request.requestKind) {
    case "command":
      return bashSignature(shellCommand(request.prompt));
    case "file-change":
      return pathSignature("Edit", promptPaths(request.prompt), root);
    case "file-read":
      return pathSignature("Read", promptPaths(request.prompt), root);
    case "mcp-elicitation":
      return request.appName ? `mcp:${request.appName}` : "mcp";
    case "permission":
      return "Permission";
    default:
      return request.requestKind;
  }
};

/** What the review shows as an example of the request. */
export const requestExample = (request: SignatureRequest) =>
  (request.subject?.url ?? request.subject?.path ?? firstLine(request.prompt)).slice(0, 200);

/**
 * The Claude Code permission rule for a signature, to hide its tool from a session. Signatures
 * Claude can't express (`Edit(outside worktree)`) return null and are denied when asked instead.
 */
export const claudeToolPattern = (signature: string): string | null => {
  if (signature.startsWith("mcp:")) {
    const name = signature.slice(4);
    const dot = name.indexOf(".");
    return dot === -1 ? `mcp__${name}` : `mcp__${name.slice(0, dot)}__${name.slice(dot + 1)}`;
  }
  return signature.endsWith(OUTSIDE) || signature === "Permission" ? null : signature;
};
