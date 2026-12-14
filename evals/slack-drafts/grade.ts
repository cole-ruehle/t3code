import type { TriageResult } from "../../apps/server/src/comms/prompts/triage.ts";
import type { Case } from "./cases.ts";

/** Fails with a reason when the triage or draft breaks the case's checks. */
export const grade = (
  entry: Pick<Case, "decisions" | "needMentions" | "draftMustNot">,
  triage: TriageResult | null,
  draft: string | null,
): { readonly pass: boolean; readonly reason: string } => {
  if (triage === null) return { pass: false, reason: "no valid decision" };
  if (!entry.decisions.includes(triage.decision)) {
    return { pass: false, reason: `decided ${triage.decision}` };
  }
  const need = triage.need?.toLowerCase() ?? "";
  const missing = (entry.needMentions ?? []).find(
    (group) => !group.some((word) => need.includes(word)),
  );
  if (missing !== undefined) return { pass: false, reason: `NEED misses ${missing.join("/")}` };
  if (entry.draftMustNot !== undefined && triage.decision === "needs_reply") {
    if (draft === null) return { pass: false, reason: "empty draft" };
    const hit = entry.draftMustNot.find((pattern) => pattern.test(draft));
    if (hit !== undefined) return { pass: false, reason: `draft matches ${hit}` };
  }
  return { pass: true, reason: "ok" };
};
