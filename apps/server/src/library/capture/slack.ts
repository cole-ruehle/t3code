import type { SlackThreadContext } from "@t3tools/contracts";

import type { Captured } from "./source.ts";

const clip = (text: string, limit: number) =>
  text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`;

/** The thread as a transcript: who said what when, the files they mentioned, and its permalink. */
export const captureSlackThread = (
  context: SlackThreadContext & { readonly sample: boolean },
): Captured => {
  const where = context.where ?? "a direct message";
  const first = context.messages[0]?.text.replace(/\s+/g, " ").trim() ?? "";
  const body = context.messages
    .map((message) => {
      const author = message.mine ? `${message.author} (me)` : message.author;
      const files = message.files.length === 0 ? "" : `\n[files: ${message.files.join(", ")}]`;
      return `${author} · ${message.at}\n${message.text}${files}`;
    })
    .join("\n\n");
  const permalink = context.permalink === null ? "" : `Permalink: ${context.permalink}\n`;
  return {
    title: clip(first === "" ? `Slack thread in ${where}` : `${where}: ${first}`, 100),
    kind: "Slack thread",
    text: `# Slack thread in ${where}\n${permalink}\n${body}\n`,
    sourceUri: context.permalink,
    sample: context.sample,
  };
};
