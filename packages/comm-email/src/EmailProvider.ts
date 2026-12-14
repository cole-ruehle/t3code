import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class EmailApiError extends Schema.TaggedError<EmailApiError>()("EmailApiError", {
  operation: Schema.String,
  /** `unauthorized`, `cursor_expired`, `not_found`, `http_<status>`, `network_error` or `invalid_response`. */
  code: Schema.String,
}) {
  override get message(): string {
    return `Email ${this.operation}: ${this.code}`;
  }
}

export interface EmailAddress {
  readonly name: string | null;
  readonly email: string;
}

export interface EmailMessage {
  readonly id: string;
  readonly threadId: string;
  /** The RFC 2822 `Message-ID`, which a reply names in `In-Reply-To`. */
  readonly messageId: string | null;
  readonly references: string | null;
  readonly from: EmailAddress;
  readonly replyTo: ReadonlyArray<EmailAddress>;
  readonly to: ReadonlyArray<EmailAddress>;
  readonly cc: ReadonlyArray<EmailAddress>;
  readonly subject: string;
  /** ISO time the mailbox received it. */
  readonly at: string;
  readonly labels: ReadonlyArray<string>;
  /** The headers drop rules read, lowercased names. */
  readonly headers: Readonly<Record<string, string>>;
  /** The plain text body, quoted history included. */
  readonly text: string;
  readonly attachments: ReadonlyArray<string>;
  /** An inline `text/calendar` part, as meeting invites carry. */
  readonly calendar: string | null;
}

export interface EmailThread {
  readonly id: string;
  readonly messages: ReadonlyArray<EmailMessage>;
}

export interface EmailChange {
  readonly id: string;
  readonly threadId: string;
  /** Labels when it was added, so drafts are skipped without reading them. */
  readonly labels: ReadonlyArray<string>;
}

type Api<A> = Effect.Effect<A, EmailApiError>;

/** What T3 Code asks of a mailbox: Gmail now, Microsoft Graph behind the same shape later. */
export interface EmailProvider {
  readonly mode: "gmail" | "stub";
  /** My address and the mailbox's current cursor. */
  readonly profile: Api<{ readonly address: string; readonly cursor: string }>;
  /** Messages added since `cursor`, and the cursor to read from next. Fails `cursor_expired` when too old. */
  readonly listChanges: (
    cursor: string,
  ) => Api<{ readonly changes: ReadonlyArray<EmailChange>; readonly cursor: string }>;
  readonly getMessage: (id: string) => Api<EmailMessage>;
  readonly getThread: (threadId: string) => Api<EmailThread>;
  /** `raw` is a whole RFC 2822 message, as `buildReply` makes it. */
  readonly createDraft: (threadId: string, raw: string) => Api<{ readonly draftId: string }>;
  readonly updateDraft: (draftId: string, threadId: string, raw: string) => Api<void>;
  readonly sendDraft: (draftId: string) => Api<{ readonly messageId: string }>;
  /** Sends `raw` (a `buildCalendarResponse` message) at once, in the invite's thread. */
  readonly replyToInvite: (threadId: string, raw: string) => Api<{ readonly messageId: string }>;
}
