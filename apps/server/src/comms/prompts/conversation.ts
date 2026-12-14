import { frameUntrusted, untrustedNotice } from "../../scheduledTasks/webhookTemplate.ts";

export interface IntakeMessage {
  readonly author: string;
  readonly at: string;
  readonly text: string;
  readonly files: ReadonlyArray<string>;
  readonly mine: boolean;
}

/** What a source hands intake: the conversation so far, oldest first, ending with the new message. */
export interface IntakeConversation {
  /** `Slack` or `email`. */
  readonly source: string;
  /** Where it happened, such as `a DM with Priya Shah` or `#infra`. */
  readonly where: string;
  /** My name there. */
  readonly me: string;
  readonly messages: ReadonlyArray<IntakeMessage>;
}

/**
 * The conversation framed as untrusted data. Author names and file names come from the source
 * too, so they sit inside the frame with the text.
 */
export const framedConversation = (conversation: IntakeConversation, frameId: string) => {
  const tag = `source-data-${frameId}`;
  const body = conversation.messages
    .map((message) => {
      const author = message.mine ? `${message.author} (me)` : message.author;
      const files = message.files.length === 0 ? "" : `\n[files: ${message.files.join(", ")}]`;
      return `${author} · ${message.at}\n${message.text}${files}`;
    })
    .join("\n\n");
  return {
    tag,
    block: frameUntrusted(body, tag),
    notice: untrustedNotice(tag, `${conversation.source} (${conversation.where})`),
    frame: (text: string) => frameUntrusted(text, tag),
  };
};

/** Models wrap answers in fences or labels, and copy the mention breaks the frame inserts. */
export const cleanReply = (text: string) =>
  text
    .replaceAll("⁠", "")
    .trim()
    .replace(/^```[a-z]*\n([\s\S]*?)\n```$/i, "$1")
    .trim();
