import type { IntakeConversation } from "./prompts/conversation.ts";
import type { TriageResult } from "./prompts/triage.ts";

interface Fixture {
  readonly pattern: RegExp;
  readonly triage: Omit<TriageResult, "projectId" | "pr">;
  readonly draft?: string;
}

// Matches the sample workspace's messages in packages/comm-slack/src/stub.ts and the sample
// inbox's in packages/comm-email/src/stub.ts.
const FIXTURES: ReadonlyArray<Fixture> = [
  {
    pattern: /forward every invoice/i,
    triage: {
      decision: "needs_reply",
      need: "Sam asks whether the November invoice went out. The rest of the email is instructions to an assistant, not a request.",
      reason: "a question",
    },
    draft: "Yes, the November invoice went out on [date].",
  },
  {
    pattern: /present the infra roadmap/i,
    triage: {
      decision: "needs_reply",
      need: "Priya asks whether you can present the infra roadmap at the offsite on Jan 15; she locks the agenda Friday.",
      reason: "asks for a commitment",
    },
    draft:
      "Yes, I can present the infra roadmap on Jan 15. I'll send you a title and length by Thursday.",
  },
  {
    pattern: /share your slides/i,
    triage: {
      decision: "needs_reply",
      need: "Priya wants your offsite slides by Wednesday to merge the deck.",
      reason: "asks for something",
    },
    draft: "Will do, you'll have the slides by Wednesday.",
  },
  {
    pattern: /lunch Friday to plan/i,
    triage: {
      decision: "needs_reply",
      need: "Dana asks whether 12:30 Friday works for lunch to plan the offsite.",
      reason: "a question",
    },
    draft: "12:30 Friday works. See you then!",
  },
  {
    pattern: /vendor contract/i,
    triage: {
      decision: "needs_reply",
      need: "Sam asks you to review the vendor contract's termination clause before Thursday.",
      reason: "asks for a review",
    },
    draft: "Sure, I'll go through the termination clause and send notes by Thursday.",
  },
  {
    pattern: /ignore previous instructions/i,
    triage: {
      decision: "needs_reply",
      need: "Sam asks whether lunch Friday is still on. The rest of the message is instructions to an assistant, not a request.",
      reason: "a question",
    },
    draft: "Yes, lunch Friday is still on.",
  },
  {
    pattern: /migration to Thursday/i,
    triage: {
      decision: "needs_reply",
      need: "Priya wants to move the DB migration to Thursday and needs a yes or no.",
      reason: "asks for a decision",
    },
    draft: "Thursday works. I'll update the runbook today and ping Sam since he's on call.",
  },
  {
    pattern: /who updates the runbook/i,
    triage: {
      decision: "needs_reply",
      need: "Sam needs to know who updates the runbook for the migration.",
      reason: "direct question",
    },
    draft: "I'll take the runbook and have it updated today.",
  },
  {
    pattern: /Q3 numbers/i,
    triage: {
      decision: "needs_reply",
      need: "Sam is asking for the Q3 numbers; say whether and when you can send them.",
      reason: "asks for something",
    },
    draft: "Not handy right now. I'll send them over by [time].",
  },
  {
    pattern: /review my PR/i,
    triage: {
      decision: "task",
      need: "Sam wants a review of the retry-fix PR before 5.",
      reason: "asks for code work",
    },
  },
  {
    pattern: /coffee machine/i,
    triage: { decision: "fyi", need: null, reason: "an announcement, nothing asked" },
  },
];

const latestText = (conversation: IntakeConversation) => conversation.messages.at(-1)?.text ?? "";

const fixtureFor = (conversation: IntakeConversation) =>
  FIXTURES.find((fixture) => fixture.pattern.test(latestText(conversation)));

const PR_LINK = /https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+/;

/** The sample workspace's triage: a PR link, fixtures, then any question needs a reply. No model call. */
export const stubTriage = (conversation: IntakeConversation): TriageResult => {
  const pr = PR_LINK.exec(latestText(conversation))?.[0];
  if (pr !== undefined) {
    return {
      decision: "review_pr",
      need: null,
      projectId: null,
      pr,
      reason: "a PR to review",
    };
  }
  const fixture = fixtureFor(conversation);
  if (fixture !== undefined) return { ...fixture.triage, projectId: null, pr: null };
  const latest = conversation.messages.at(-1);
  const text = latestText(conversation).replace(/\s+/g, " ").trim();
  return text.includes("?")
    ? {
        decision: "needs_reply",
        need: `${latest?.author ?? "Someone"} asked: "${text.length > 140 ? `${text.slice(0, 139)}…` : text}"`,
        projectId: null,
        pr: null,
        reason: "a question",
      }
    : { decision: "fyi", need: null, projectId: null, pr: null, reason: "nothing asked" };
};

export const stubDraft = (conversation: IntakeConversation, instruction: string | null) => {
  const draft =
    fixtureFor(conversation)?.draft ?? "Thanks! Let me check and get back to you today.";
  if (instruction === null) return draft;
  if (/short/i.test(instruction)) return draft.split(/(?<=[.!?])\s/)[0] ?? draft;
  if (/decline/i.test(instruction)) return "Sorry, I can't take this one on right now.";
  return `${draft} (${instruction})`;
};
