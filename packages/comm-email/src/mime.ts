import type { EmailAddress } from "./EmailProvider.ts";

/** A MIME part as Gmail's `format=full` returns it. */
export interface MimePart {
  readonly mimeType?: string | undefined;
  readonly filename?: string | undefined;
  readonly headers?: ReadonlyArray<{ readonly name: string; readonly value: string }> | undefined;
  readonly body?: { readonly data?: string | undefined } | undefined;
  readonly parts?: ReadonlyArray<MimePart> | undefined;
}

export const decodeBase64Url = (data: string) => Buffer.from(data, "base64url").toString("utf8");

export const encodeBase64Url = (text: string) => Buffer.from(text, "utf8").toString("base64url");

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  "#39": "'",
  nbsp: " ",
};

export const htmlToText = (html: string) =>
  html
    .replace(/<(head|style|script|noscript|svg|template)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_, name: string) => ENTITIES[name] ?? "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const findPart = (part: MimePart, mimeType: string, named = false): MimePart | undefined => {
  // Outlook names its calendar part `meeting.ics` while still sending it inline.
  if (part.mimeType === mimeType && (named || !part.filename) && part.body?.data) return part;
  for (const child of part.parts ?? []) {
    const found = findPart(child, mimeType, named);
    if (found !== undefined) return found;
  }
  return undefined;
};

/** The text/plain body, or the text/html one flattened to text. */
export const textOf = (payload: MimePart) => {
  const plain = findPart(payload, "text/plain")?.body?.data;
  if (plain !== undefined) return decodeBase64Url(plain).replace(/\r\n/g, "\n").trim();
  const html = findPart(payload, "text/html")?.body?.data;
  return html === undefined ? "" : htmlToText(decodeBase64Url(html));
};

/** An inline `text/calendar` part, as meeting invites carry one. */
export const calendarOf = (payload: MimePart): string | null => {
  const data = findPart(payload, "text/calendar", true)?.body?.data;
  return data === undefined ? null : decodeBase64Url(data);
};

export const attachmentsOf = (payload: MimePart): ReadonlyArray<string> => [
  ...(payload.filename ? [payload.filename] : []),
  ...(payload.parts ?? []).flatMap(attachmentsOf),
];

export const headersOf = (payload: MimePart) =>
  Object.fromEntries(
    (payload.headers ?? []).map((header) => [header.name.toLowerCase(), header.value]),
  );

// Commas inside quotes or angle brackets don't separate addresses.
const splitAddresses = (value: string) => {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let angled = false;
  for (const char of value) {
    if (char === '"') quoted = !quoted;
    else if (char === "<" && !quoted) angled = true;
    else if (char === ">" && !quoted) angled = false;
    if (char === "," && !quoted && !angled) {
      parts.push(current);
      current = "";
    } else current += char;
  }
  return [...parts, current].map((part) => part.trim()).filter((part) => part !== "");
};

export const parseAddress = (value: string): EmailAddress => {
  const angled = value.match(/^(.*)<([^>]+)>\s*$/);
  if (angled === null) return { name: null, email: value.trim().toLowerCase() };
  const name = (angled[1] ?? "")
    .trim()
    .replace(/^"(.*)"$/, "$1")
    .trim();
  return { name: name === "" ? null : name, email: (angled[2] ?? "").trim().toLowerCase() };
};

export const parseAddressList = (value: string | undefined): ReadonlyArray<EmailAddress> =>
  value === undefined ? [] : splitAddresses(value).map(parseAddress);

export const displayName = (address: EmailAddress) => address.name ?? address.email;

const QUOTE_STARTS = [
  /^On\s[\s\S]{0,300}?wrote:[ \t]*$/m,
  /^-{2,}\s*Original Message\s*-{2,}/im,
  /^From:\s.*\n(?:.*\n){0,3}?(?:Sent|Date):\s/m,
  /^>/m,
];

/** The new text of a message, and the quoted history under it. */
export const splitQuoted = (text: string) => {
  const at = Math.min(
    ...QUOTE_STARTS.map((pattern) => pattern.exec(text)?.index ?? text.length),
    text.length,
  );
  return { body: text.slice(0, at).trimEnd(), quoted: text.slice(at).trim() };
};

export const replySubject = (subject: string) =>
  /^re:/i.test(subject.trim()) ? subject.trim() : `Re: ${subject.trim()}`;

const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ");

// RFC 2047 encoded-word for anything outside printable ASCII.
const encodeWord = (value: string) =>
  /^[\x20-\x7e]*$/.test(value)
    ? value
    : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;

export const formatAddress = (address: EmailAddress) =>
  address.name === null
    ? address.email
    : `${encodeWord(`"${oneLine(address.name).replace(/"/g, "'")}"`)} <${address.email}>`;

export interface ReplyInput {
  readonly to: ReadonlyArray<EmailAddress>;
  readonly cc: ReadonlyArray<EmailAddress>;
  readonly subject: string;
  /** The `Message-ID` of the message answered. */
  readonly inReplyTo: string | null;
  /** That message's `References`, which the reply extends. */
  readonly references: string | null;
  readonly text: string;
}

const base64Lines = (text: string) =>
  Buffer.from(text.replace(/\r?\n/g, "\r\n"), "utf8")
    .toString("base64")
    .replace(/.{76}/g, "$&\r\n");

const replyHeaders = (input: Omit<ReplyInput, "text">) => {
  const references = [input.references, input.inReplyTo]
    .filter((value): value is string => value !== null && value.trim() !== "")
    .map(oneLine)
    .join(" ");
  return [
    `To: ${input.to.map(formatAddress).join(", ")}`,
    ...(input.cc.length === 0 ? [] : [`Cc: ${input.cc.map(formatAddress).join(", ")}`]),
    `Subject: ${encodeWord(oneLine(input.subject))}`,
    ...(input.inReplyTo === null ? [] : [`In-Reply-To: ${oneLine(input.inReplyTo)}`]),
    ...(references === "" ? [] : [`References: ${references}`]),
    "MIME-Version: 1.0",
  ];
};

/** A plain text reply as RFC 2822, threaded by `In-Reply-To` and `References`. */
export const buildReply = (input: ReplyInput) =>
  [
    ...replyHeaders({ ...input, subject: replySubject(input.subject) }),
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(input.text),
  ].join("\r\n");

const CALENDAR_BOUNDARY = "t3code-calendar-response";

/** An iCalendar response (`REPLY`, `COUNTER`) with a readable text part, threaded like a reply. */
export const buildCalendarResponse = (
  input: ReplyInput & { readonly ics: string; readonly method: "REPLY" | "COUNTER" },
) =>
  [
    ...replyHeaders(input),
    `Content-Type: multipart/alternative; boundary="${CALENDAR_BOUNDARY}"`,
    "",
    `--${CALENDAR_BOUNDARY}`,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(input.text),
    `--${CALENDAR_BOUNDARY}`,
    `Content-Type: text/calendar; charset="UTF-8"; method=${input.method}`,
    "Content-Transfer-Encoding: base64",
    "",
    base64Lines(input.ics),
    `--${CALENDAR_BOUNDARY}--`,
    "",
  ].join("\r\n");

/** Reply-all to `message`, without me: its Reply-To or sender, and everyone else it went to. */
export const replyRecipients = (
  message: {
    readonly from: EmailAddress;
    readonly replyTo: ReadonlyArray<EmailAddress>;
    readonly to: ReadonlyArray<EmailAddress>;
    readonly cc: ReadonlyArray<EmailAddress>;
  },
  me: string,
) => {
  const mine = me.toLowerCase();
  const to = (message.replyTo.length > 0 ? message.replyTo : [message.from]).filter(
    (address) => address.email !== mine,
  );
  const taken = new Set([mine, ...to.map((address) => address.email)]);
  const cc = [...message.to, ...message.cc].filter((address) => {
    if (taken.has(address.email)) return false;
    taken.add(address.email);
    return true;
  });
  return { to, cc };
};
