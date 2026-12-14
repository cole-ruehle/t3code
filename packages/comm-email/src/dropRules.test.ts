import { describe, expect, it } from "@effect/vitest";

import { classifyEmail } from "./dropRules.ts";
import type { EmailMessage } from "./EmailProvider.ts";

const ME = "me@example.com";

const message = (fields: Partial<EmailMessage>): EmailMessage => ({
  id: "m1",
  threadId: "t1",
  messageId: null,
  references: null,
  from: { name: "Priya", email: "priya@example.com" },
  replyTo: [],
  to: [{ name: null, email: ME }],
  cc: [],
  subject: "Hi",
  at: "2026-12-14T12:00:00.000Z",
  labels: ["INBOX"],
  headers: {},
  text: "Can you make it?",
  attachments: [],
  calendar: null,
  ...fields,
});

const cases: ReadonlyArray<[string, Partial<EmailMessage>, string, string]> = [
  ["a direct email", {}, "accepted", "direct"],
  ["an email I'm cc'd on", { to: [{ name: null, email: "team@example.com" }] }, "accepted", "cc"],
  ["my own sent mail", { labels: ["SENT"] }, "dropped", "own_message"],
  [
    "mail from my address",
    { from: { name: null, email: "Me@Example.com" } },
    "dropped",
    "own_message",
  ],
  ["a draft", { labels: ["DRAFT"] }, "dropped", "draft"],
  ["spam", { labels: ["SPAM"] }, "dropped", "spam"],
  ["archived by a filter", { labels: [] }, "dropped", "not_inbox"],
  [
    "a newsletter",
    { headers: { "list-unsubscribe": "<https://x.example/u>" } },
    "dropped",
    "mailing_list",
  ],
  ["a mailing list", { headers: { "list-id": "<dev.lists.example>" } }, "dropped", "mailing_list"],
  ["Promotions", { labels: ["INBOX", "CATEGORY_PROMOTIONS"] }, "dropped", "promotions"],
  ["Social", { labels: ["INBOX", "CATEGORY_SOCIAL"] }, "dropped", "social"],
  ["Updates", { labels: ["INBOX", "CATEGORY_UPDATES"] }, "dropped", "updates"],
  ["Forums", { labels: ["INBOX", "CATEGORY_FORUMS"] }, "dropped", "forums"],
  [
    "a no-reply sender",
    { from: { name: null, email: "no-reply@bank.example" } },
    "dropped",
    "no_reply",
  ],
  [
    "a noreply+tag sender",
    { from: { name: null, email: "noreply+abc@x.example" } },
    "dropped",
    "no_reply",
  ],
  [
    "a GitHub notification",
    { from: { name: "Sam", email: "notifications@github.com" } },
    "dropped",
    "notification",
  ],
  [
    "an alerts sender",
    { from: { name: null, email: "alerts@ci.example" } },
    "dropped",
    "notification",
  ],
  ["an auto-reply", { headers: { "auto-submitted": "auto-replied" } }, "dropped", "auto_reply"],
  ["bulk mail", { headers: { precedence: "bulk" } }, "dropped", "auto_reply"],
  ["Auto-Submitted: no", { headers: { "auto-submitted": "no" } }, "accepted", "direct"],
];

describe("classifyEmail", () => {
  it.each(cases)("%s", (_name, fields, decision, reason) => {
    expect(classifyEmail(message(fields), ME)).toEqual({ decision, reason });
  });
});
