import * as Schema from "effect/Schema";

import { IsoDateTime, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { InvitePartstat, ItemId } from "./items.ts";

/** `stub` is the built-in sample inbox, for demos without a real mailbox. */
export const EmailConnectionMode = Schema.Literals(["gmail", "stub"]);
export type EmailConnectionMode = typeof EmailConnectionMode.Type;

export const EmailAccount = Schema.Struct({
  address: Schema.String,
  mode: EmailConnectionMode,
});
export type EmailAccount = typeof EmailAccount.Type;

export const EmailConnectionStatus = Schema.Struct({
  account: Schema.NullOr(EmailAccount),
  lastPollAt: Schema.NullOr(IsoDateTime),
  /** Why the last poll failed, as the provider reported it. */
  detail: Schema.NullOr(Schema.String),
});
export type EmailConnectionStatus = typeof EmailConnectionStatus.Type;

/** My own Google Cloud OAuth client; T3 Code ships none. */
export const EmailAuthorizeInput = Schema.Struct({
  clientId: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
  clientSecret: TrimmedNonEmptyString.check(Schema.isMaxLength(256)),
});
export type EmailAuthorizeInput = typeof EmailAuthorizeInput.Type;

export const EmailAuthorization = Schema.Struct({ authorizationUrl: Schema.String });
export type EmailAuthorization = typeof EmailAuthorization.Type;

export const EmailConnectInput = Schema.Union([
  /** The address the browser landed on after approving, pasted back. */
  Schema.Struct({ callbackUrl: Schema.String.check(Schema.isMaxLength(4096)) }),
  Schema.Struct({ mode: Schema.Literal("stub") }),
]);
export type EmailConnectInput = typeof EmailConnectInput.Type;

export const EmailEmptyInput = Schema.Struct({});

export const EmailThreadContextInput = Schema.Struct({ itemId: ItemId });
export type EmailThreadContextInput = typeof EmailThreadContextInput.Type;

export const EmailThreadAddress = Schema.Struct({
  name: Schema.NullOr(Schema.String),
  email: Schema.String,
});
export type EmailThreadAddress = typeof EmailThreadAddress.Type;

export const EmailThreadMessage = Schema.Struct({
  id: Schema.String,
  from: EmailThreadAddress,
  to: Schema.Array(EmailThreadAddress),
  cc: Schema.Array(EmailThreadAddress),
  at: IsoDateTime,
  /** The new text, without the quoted history. */
  text: Schema.String,
  quoted: Schema.String,
  /** Attachment names only; their content is never read here. */
  attachments: Schema.Array(Schema.String),
  mine: Schema.Boolean,
});
export type EmailThreadMessage = typeof EmailThreadMessage.Type;

/** An email Item's thread as the mailbox has it now. */
export const EmailThreadContext = Schema.Struct({
  subject: Schema.String,
  permalink: Schema.NullOr(Schema.String),
  messages: Schema.Array(EmailThreadMessage),
});
export type EmailThreadContext = typeof EmailThreadContext.Type;

export const EmailInviteAttendee = Schema.Struct({
  ...EmailThreadAddress.fields,
  /** As the invite lists it, such as `ACCEPTED` or `NEEDS-ACTION`. */
  partstat: Schema.String,
});
export type EmailInviteAttendee = typeof EmailInviteAttendee.Type;

export const EmailInviteConflict = Schema.Struct({
  itemId: ItemId,
  title: Schema.String,
  start: IsoDateTime,
  end: IsoDateTime,
});
export type EmailInviteConflict = typeof EmailInviteConflict.Type;

/** An invite Item's meeting as its latest invite email describes it. */
export const EmailInviteContext = Schema.Struct({
  summary: Schema.String,
  start: IsoDateTime,
  end: IsoDateTime,
  allDay: Schema.Boolean,
  recurring: Schema.Boolean,
  location: Schema.NullOr(Schema.String),
  conferenceUrl: Schema.NullOr(Schema.String),
  organizer: Schema.NullOr(EmailThreadAddress),
  attendees: Schema.Array(EmailInviteAttendee),
  partstat: InvitePartstat,
  cancelled: Schema.Boolean,
  /** Other invites I accepted here that overlap it; real free/busy needs a calendar. */
  conflicts: Schema.Array(EmailInviteConflict),
});
export type EmailInviteContext = typeof EmailInviteContext.Type;

export class EmailError extends Schema.TaggedError<EmailError>()("EmailError", {
  reason: Schema.Literals(["invalid-client", "unauthorized", "not-connected", "failed"]),
  detail: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}
