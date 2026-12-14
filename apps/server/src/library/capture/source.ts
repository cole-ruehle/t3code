import * as Schema from "effect/Schema";

/** Where a reference was captured from; stored so a refresh can capture it again. */
export const ReferenceSource = Schema.Union([
  Schema.Struct({ type: Schema.Literal("file"), path: Schema.String }),
  Schema.Struct({ type: Schema.Literal("url"), url: Schema.String }),
  Schema.Struct({
    type: Schema.Literal("slack"),
    channel: Schema.String,
    ts: Schema.String,
    threadTs: Schema.optional(Schema.String),
  }),
  Schema.Struct({ type: Schema.Literal("email"), threadId: Schema.String }),
]);
export type ReferenceSource = typeof ReferenceSource.Type;

/** A capture's normalized text, before secrets are redacted. */
export interface Captured {
  readonly title: string;
  /** What it is, for the distill prompt: `Slack thread`, `web page`. */
  readonly kind: string;
  readonly text: string;
  readonly sourceUri: string | null;
  /** From the sample workspace or inbox, which distill from fixtures. */
  readonly sample: boolean;
}

/** Saving the same thread, page or file again refreshes one reference. */
export const sourceKey = (source: ReferenceSource) => {
  switch (source.type) {
    case "file":
      return `file:${source.path}`;
    case "url":
      return `url:${source.url}`;
    case "slack":
      return `slack:${source.channel}:${source.threadTs ?? source.ts}`;
    case "email":
      return `email:${source.threadId}`;
  }
};

const SLACK_PERMALINK = /\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})/;
const GMAIL_THREAD_ID = /^(?:[0-9a-f]{16}|stub-[\w-]+)$/i;

/** What `reference_add` was given, or null when it is none of the kinds it takes. */
export const parseReferenceSource = (input: string): ReferenceSource | null => {
  const text = input.trim();
  if (GMAIL_THREAD_ID.test(text)) return { type: "email", threadId: text };
  if (text.startsWith("/")) return { type: "file", path: text };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol === "file:") return { type: "file", path: decodeURIComponent(url.pathname) };
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const slack = url.hostname.endsWith(".slack.com") ? SLACK_PERMALINK.exec(url.pathname) : null;
  if (slack !== null) {
    const threadTs = url.searchParams.get("thread_ts");
    return {
      type: "slack",
      channel: slack[1]!,
      ts: `${slack[2]}.${slack[3]}`,
      ...(threadTs === null ? {} : { threadTs }),
    };
  }
  if (url.hostname === "mail.google.com") {
    const threadId = url.hash.split("/").at(-1) ?? "";
    return GMAIL_THREAD_ID.test(threadId) ? { type: "email", threadId } : null;
  }
  return { type: "url", url: url.href };
};
