import { describe, expect, it } from "@effect/vitest";

import {
  buildReply,
  encodeBase64Url,
  parseAddressList,
  replyRecipients,
  splitQuoted,
  textOf,
} from "./mime.ts";

const header = (raw: string, name: string) =>
  raw.split("\r\n\r\n")[0]?.match(new RegExp(`^${name}: (.*)$`, "m"))?.[1];
const bodyOf = (raw: string) =>
  Buffer.from((raw.split("\r\n\r\n")[1] ?? "").replace(/\r\n/g, ""), "base64").toString("utf8");

describe("textOf", () => {
  it("prefers text/plain in a multipart message", () => {
    const payload = {
      mimeType: "multipart/mixed",
      parts: [
        {
          mimeType: "multipart/alternative",
          parts: [
            { mimeType: "text/plain", body: { data: encodeBase64Url("Hello\r\nthere") } },
            { mimeType: "text/html", body: { data: encodeBase64Url("<p>Hello</p>") } },
          ],
        },
        { mimeType: "application/pdf", filename: "deck.pdf", body: {} },
      ],
    };
    expect(textOf(payload)).toBe("Hello\nthere");
  });

  it("flattens HTML when there is no text part", () => {
    const payload = {
      mimeType: "text/html",
      body: { data: encodeBase64Url("<style>p{}</style><p>Hi &amp; bye</p><br>Next") },
    };
    expect(textOf(payload)).toBe("Hi & bye\n\nNext");
  });
});

describe("splitQuoted", () => {
  it("cuts at a Gmail attribution that wraps", () => {
    const text =
      "Sounds good.\n\nOn Mon, Dec 14, 2026 at 9:00 AM Priya Shah <\npriya@x.com> wrote:\n> Lunch?";
    expect(splitQuoted(text)).toEqual({
      body: "Sounds good.",
      quoted: "On Mon, Dec 14, 2026 at 9:00 AM Priya Shah <\npriya@x.com> wrote:\n> Lunch?",
    });
  });

  it("cuts at an Outlook header block", () => {
    const text = "Yes.\n\nFrom: Sam Lee\nSent: Monday\nTo: Me\nSubject: Q";
    expect(splitQuoted(text).body).toBe("Yes.");
  });

  it("keeps a message with no history whole", () => {
    expect(splitQuoted("Just this.")).toEqual({ body: "Just this.", quoted: "" });
  });
});

describe("parseAddressList", () => {
  it("keeps commas inside quoted names", () => {
    expect(parseAddressList('"Shah, Priya" <Priya@X.com>, sam@x.com')).toEqual([
      { name: "Shah, Priya", email: "priya@x.com" },
      { name: null, email: "sam@x.com" },
    ]);
  });
});

describe("buildReply", () => {
  it("threads the reply and encodes the body", () => {
    const raw = buildReply({
      to: [{ name: "Priya Shah", email: "priya@x.com" }],
      cc: [{ name: null, email: "sam@x.com" }],
      subject: "Offsite",
      inReplyTo: "<b@x.com>",
      references: "<a@x.com>",
      text: "Yes, Jan 15 works.\nSee you — Cole",
    });
    expect(header(raw, "To")).toBe('"Priya Shah" <priya@x.com>');
    expect(header(raw, "Cc")).toBe("sam@x.com");
    expect(header(raw, "Subject")).toBe("Re: Offsite");
    expect(header(raw, "In-Reply-To")).toBe("<b@x.com>");
    expect(header(raw, "References")).toBe("<a@x.com> <b@x.com>");
    expect(bodyOf(raw)).toBe("Yes, Jan 15 works.\r\nSee you — Cole");
  });

  it("keeps Re: and encodes non-ASCII subjects, with no header injection", () => {
    const raw = buildReply({
      to: [{ name: null, email: "a@x.com" }],
      cc: [],
      subject: "RE: Café\r\nBcc: evil@x.com",
      inReplyTo: null,
      references: null,
      text: "ok",
    });
    expect(raw.split("\r\n\r\n")[0]).not.toMatch(/^Bcc:/m);
    expect(header(raw, "Subject")).toMatch(/^=\?UTF-8\?B\?/);
    expect(header(raw, "In-Reply-To")).toBeUndefined();
  });
});

describe("replyRecipients", () => {
  it("replies to all but me, preferring Reply-To", () => {
    expect(
      replyRecipients(
        {
          from: { name: "Priya", email: "priya@x.com" },
          replyTo: [{ name: null, email: "team@x.com" }],
          to: [
            { name: null, email: "me@x.com" },
            { name: null, email: "sam@x.com" },
          ],
          cc: [{ name: null, email: "team@x.com" }],
        },
        "ME@x.com",
      ),
    ).toEqual({
      to: [{ name: null, email: "team@x.com" }],
      cc: [{ name: null, email: "sam@x.com" }],
    });
  });
});
