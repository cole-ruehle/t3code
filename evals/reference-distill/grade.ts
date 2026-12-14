import type { LibraryMeaning } from "@t3tools/contracts";

import type { Case } from "./cases.ts";

const missingGroup = (
  lines: ReadonlyArray<string>,
  groups: ReadonlyArray<ReadonlyArray<string>> | undefined,
) => {
  const text = lines.join("\n").toLowerCase();
  return (groups ?? []).find((group) => !group.some((word) => text.includes(word)));
};

/** Fails with a reason when the meaning record misses a decision, answer or open question. */
export const grade = (
  entry: Pick<Case, "decisionMentions" | "answerMentions" | "openQuestionMentions" | "mustNot">,
  meaning: LibraryMeaning | null,
): { readonly pass: boolean; readonly reason: string } => {
  if (meaning === null) return { pass: false, reason: "no meaning record" };
  const checks = [
    ["decisions", meaning.decisions, entry.decisionMentions],
    ["answers", meaning.answers, entry.answerMentions],
    ["openQuestions", meaning.openQuestions, entry.openQuestionMentions],
  ] as const;
  for (const [field, lines, groups] of checks) {
    const missing = missingGroup(lines, groups);
    if (missing !== undefined) return { pass: false, reason: `${field} miss ${missing.join("/")}` };
  }
  const all = [meaning.gist, ...meaning.keyPoints, ...meaning.decisions, ...meaning.answers];
  const hit = entry.mustNot?.find((pattern) => all.some((line) => pattern.test(line.trim())));
  if (hit !== undefined) return { pass: false, reason: `matches ${hit}` };
  return { pass: true, reason: "ok" };
};
