import { expect, it } from "@effect/vitest";

import { findSecret, redactSecrets } from "./secretGuard.ts";

// Assembled at runtime so push protection doesn't flag the fixtures as real tokens.
const SLACK = ["xoxb", "1234567890", "abcdefghijklmnop"].join("-");

it.each([
  [`bot token ${SLACK}`, "Slack token"],
  ["xapp-1-A0123456789-abcdefghijklmnop", "Slack app token"],
  ["ghp_abcdefghijklmnopqrstuvwxyz0123456789", "GitHub token"],
  ["github_pat_11ABCDEFG0123456789_abcdefghijklmnopqrstuv", "GitHub token"],
  ["OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwx", "API key"],
  ["AKIAIOSFODNN7EXAMPLE is the key id", "AWS access key"],
  ["-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA", "private key"],
  ["token: Zx9qL2mN8vB4cR7tY1wE5uI3oP6aS0dF", "random-looking token"],
  ["Priya owns the DB migration", undefined],
  ["Fixed in commit 3f786850e387550fdab836ed7e6dc881de23001b", undefined],
  [
    "Spec: https://docs.google.com/document/d/1aBcD3fGhIjK4lMnOpQrStUvWxYz0123456789AbCd/edit",
    undefined,
  ],
])("findSecret(%j) is %s", (text, expected) => {
  expect(findSecret(text)).toBe(expected);
});

it("redacts credentials but keeps links and prose", () => {
  const link = "https://docs.google.com/document/d/1aBcD3fGhIjK4lMnOpQrStUvWxYz0123456789AbCd/edit";
  expect(redactSecrets(`Use ${SLACK} for the bot, spec at ${link}`)).toBe(
    `Use [redacted] for the bot, spec at ${link}`,
  );
});
