import type { EmailThreadContext } from "@t3tools/contracts";

import type { Captured } from "./source.ts";

/** The thread as a transcript of each message's new text, without the quoted history. */
export const captureEmailThread = (
  context: EmailThreadContext & { readonly sample: boolean },
): Captured => {
  const subject = context.subject === "" ? "(no subject)" : context.subject;
  const body = context.messages
    .map((message) => {
      const name = message.from.name ?? message.from.email;
      const author = message.mine ? `${name} (me)` : name;
      const files =
        message.attachments.length === 0 ? "" : `\n[files: ${message.attachments.join(", ")}]`;
      return `${author} · ${message.at}\n${message.text}${files}`;
    })
    .join("\n\n");
  const permalink = context.permalink === null ? "" : `Permalink: ${context.permalink}\n`;
  return {
    title: subject,
    kind: "email thread",
    text: `# Email thread: ${subject}\n${permalink}\n${body}\n`,
    sourceUri: context.permalink,
    sample: context.sample,
  };
};
