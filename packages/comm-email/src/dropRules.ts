import type { EmailMessage } from "./EmailProvider.ts";

export type EmailAcceptReason = "direct" | "cc";
export type EmailDropReason =
  | "own_message"
  | "draft"
  | "spam"
  | "not_inbox"
  | "mailing_list"
  | "promotions"
  | "social"
  | "updates"
  | "forums"
  | "no_reply"
  | "notification"
  | "auto_reply";

export type EmailDecision =
  | { readonly decision: "accepted"; readonly reason: EmailAcceptReason }
  | { readonly decision: "dropped"; readonly reason: EmailDropReason };

const CATEGORY_DROPS: ReadonlyArray<readonly [string, EmailDropReason]> = [
  ["CATEGORY_PROMOTIONS", "promotions"],
  ["CATEGORY_SOCIAL", "social"],
  ["CATEGORY_UPDATES", "updates"],
  ["CATEGORY_FORUMS", "forums"],
];

const NO_REPLY = /^(no[-_.]?reply|do[-_.]?not[-_.]?reply|mailer-daemon|postmaster)([+@-]|$)/i;

// Senders whose mail is machine-written status, even when it lands in Primary.
const NOTIFICATION_SENDERS = new Set([
  "notifications@github.com",
  "noreply@github.com",
  "gitlab@mg.gitlab.com",
  "builds@circleci.com",
  "notifications@vercel.com",
  "notify@linear.app",
  "jira@atlassian.net",
  "calendar-notification@google.com",
  "drive-shares-dm-noreply@google.com",
  "comments-noreply@docs.google.com",
]);
const NOTIFICATION_LOCAL = /^(notifications?|alerts?|updates?|digest|news(letter)?)([+@-]|$)/i;

const drop = (reason: EmailDropReason): EmailDecision => ({ decision: "dropped", reason });

/** Header and label rules, checked before any model reads the message. */
export const classifyEmail = (message: EmailMessage, me: string): EmailDecision => {
  const labels = new Set(message.labels);
  const sender = message.from.email.toLowerCase();
  if (labels.has("DRAFT")) return drop("draft");
  if (labels.has("SENT") || sender === me.toLowerCase()) return drop("own_message");
  if (labels.has("SPAM") || labels.has("TRASH")) return drop("spam");
  if (!labels.has("INBOX")) return drop("not_inbox");
  if (message.headers["list-unsubscribe"] !== undefined || message.headers["list-id"] !== undefined)
    return drop("mailing_list");
  for (const [label, reason] of CATEGORY_DROPS) if (labels.has(label)) return drop(reason);
  const local = sender.split("@")[0] ?? "";
  if (NO_REPLY.test(local)) return drop("no_reply");
  if (NOTIFICATION_SENDERS.has(sender) || NOTIFICATION_LOCAL.test(local))
    return drop("notification");
  const autoSubmitted = message.headers["auto-submitted"]?.toLowerCase();
  const precedence = message.headers["precedence"]?.toLowerCase();
  if (
    (autoSubmitted !== undefined && autoSubmitted !== "no") ||
    precedence === "bulk" ||
    precedence === "list" ||
    precedence === "junk"
  )
    return drop("auto_reply");
  const direct = message.to.some((address) => address.email === me.toLowerCase());
  return { decision: "accepted", reason: direct ? "direct" : "cc" };
};
