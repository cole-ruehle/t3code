import { describe, expect, it } from "@effect/vitest";

import { buildInviteCounter, buildInviteReply, parseInvite, partstatOf } from "./ics.ts";

const crlf = (lines: ReadonlyArray<string>) => `${lines.join("\r\n")}\r\n`;

// As Google Calendar sends it: IANA TZID, folded lines, Meet link, escaped text.
const GOOGLE = crlf([
  "BEGIN:VCALENDAR",
  "PRODID:-//Google Inc//Google Calendar 70.9054//EN",
  "VERSION:2.0",
  "CALSCALE:GREGORIAN",
  "METHOD:REQUEST",
  "BEGIN:VTIMEZONE",
  "TZID:America/New_York",
  "X-LIC-LOCATION:America/New_York",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:-0500",
  "TZOFFSETTO:-0400",
  "TZNAME:EDT",
  "DTSTART:19700308T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:-0400",
  "TZOFFSETTO:-0500",
  "TZNAME:EST",
  "DTSTART:19701101T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
  "BEGIN:VEVENT",
  "DTSTART;TZID=America/New_York:20261215T100000",
  "DTEND;TZID=America/New_York:20261215T103000",
  "DTSTAMP:20261214T153012Z",
  "ORGANIZER;CN=Priya Shah:mailto:priya@example.com",
  "UID:7kukuqrfedlm2f9t0vr42q5uct@google.com",
  "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;RSVP=TRUE",
  " ;CN=Priya Shah;X-NUM-GUESTS=0:mailto:priya@example.com",
  "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=",
  " TRUE;CN=me@example.com;X-NUM-GUESTS=0:mailto:Me@Example.com",
  "X-GOOGLE-CONFERENCE:https://meet.google.com/abc-defg-hij",
  "DESCRIPTION:Walk through the roadmap\\, then agree the agenda.\\n\\nJoin with G",
  " oogle Meet: https://meet.google.com/abc-defg-hij\\n\\n-::~:~::~:~:~:~:~:~:~:~:~",
  "LOCATION:",
  "SEQUENCE:0",
  "STATUS:CONFIRMED",
  "SUMMARY:Infra roadmap review",
  "TRANSP:OPAQUE",
  "END:VEVENT",
  "END:VCALENDAR",
]);

// As Exchange sends it: a Windows TZID only its VTIMEZONE explains, quoted CN, Teams link.
const outlook = (start: string, end: string) =>
  crlf([
    "BEGIN:VCALENDAR",
    "METHOD:REQUEST",
    "PRODID:Microsoft Exchange Server 2010",
    "VERSION:2.0",
    "BEGIN:VTIMEZONE",
    "TZID:Eastern Standard Time",
    "BEGIN:STANDARD",
    "DTSTART:16010101T020000",
    "TZOFFSETFROM:-0400",
    "TZOFFSETTO:-0500",
    "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=1SU;BYMONTH=11",
    "END:STANDARD",
    "BEGIN:DAYLIGHT",
    "DTSTART:16010101T020000",
    "TZOFFSETFROM:-0500",
    "TZOFFSETTO:-0400",
    "RRULE:FREQ=YEARLY;INTERVAL=1;BYDAY=2SU;BYMONTH=3",
    "END:DAYLIGHT",
    "END:VTIMEZONE",
    "BEGIN:VEVENT",
    'ORGANIZER;CN="Ortiz, Dana":mailto:dana@example.com',
    "ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE;CN=Me:mailto:m",
    " e@example.com",
    "ATTENDEE;ROLE=OPT-PARTICIPANT;PARTSTAT=TENTATIVE;RSVP=TRUE;CN=Sam Lee:mailt",
    " o:sam@example.com",
    "DESCRIPTION;LANGUAGE=en-US:Budget sync.\\n\\n_____\\nMicrosoft Teams meeting\\nJ",
    " oin on your computer\\, mobile app or room device\\nClick here to join the m",
    " eeting<https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v",
    " 2/0>\\n",
    "UID:040000008200E00074C5B7101A82E00800000000D0F7A1C2B9A2DB0100000000000000001",
    " 000000047B4F5E3A1C04A4CBA61B34A3F9C8F1E",
    "SUMMARY;LANGUAGE=en-US:Offsite budget sync",
    `DTSTART;TZID=Eastern Standard Time:${start}`,
    `DTEND;TZID=Eastern Standard Time:${end}`,
    "CLASS:PUBLIC",
    "PRIORITY:5",
    "DTSTAMP:20261214T160402Z",
    "TRANSP:OPAQUE",
    "STATUS:CONFIRMED",
    "SEQUENCE:2",
    "LOCATION;LANGUAGE=en-US:Microsoft Teams Meeting",
    "X-MICROSOFT-CDO-APPT-SEQUENCE:2",
    "END:VEVENT",
    "END:VCALENDAR",
  ]);

describe("parseInvite", () => {
  it("reads a Google Calendar invite", () => {
    const invite = parseInvite(GOOGLE)!;
    expect(invite).toMatchObject({
      method: "REQUEST",
      uid: "7kukuqrfedlm2f9t0vr42q5uct@google.com",
      sequence: 0,
      summary: "Infra roadmap review",
      start: "2026-12-15T15:00:00.000Z",
      end: "2026-12-15T15:30:00.000Z",
      allDay: false,
      location: null,
      conferenceUrl: "https://meet.google.com/abc-defg-hij",
      organizer: { name: "Priya Shah", email: "priya@example.com" },
    });
    expect(invite.attendees.map((attendee) => [attendee.email, attendee.partstat])).toEqual([
      ["priya@example.com", "ACCEPTED"],
      ["me@example.com", "NEEDS-ACTION"],
    ]);
    expect(partstatOf(invite, "me@example.com")).toBe("NEEDS-ACTION");
  });

  it.each([
    ["winter", "20261216T140000", "20261216T150000", "2026-12-16T19:00:00.000Z"],
    ["summer", "20260716T140000", "20260716T150000", "2026-07-16T18:00:00.000Z"],
  ])("reads an Outlook invite in a Windows time zone (%s)", (_, start, end, instant) => {
    const invite = parseInvite(outlook(start, end))!;
    expect(invite.start).toBe(instant);
    expect(Date.parse(invite.end) - Date.parse(invite.start)).toBe(3_600_000);
    expect(invite.uid).toMatch(/^040000008200E000.*8F1E$/);
    expect(invite.sequence).toBe(2);
    expect(invite.organizer).toEqual({ name: "Ortiz, Dana", email: "dana@example.com" });
    expect(invite.location).toBe("Microsoft Teams Meeting");
    expect(invite.conferenceUrl).toBe(
      "https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0",
    );
    expect(invite.attendees[1]).toEqual({
      name: "Sam Lee",
      email: "sam@example.com",
      partstat: "TENTATIVE",
    });
  });

  it("returns null for text without an event", () => {
    expect(parseInvite("BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\nEND:VCALENDAR\r\n")).toBeNull();
  });
});

describe("buildInviteReply", () => {
  const now = "2026-12-14T17:00:00.000Z";

  it("answers as me with my PARTSTAT, the invite's UID and SEQUENCE, and my note", () => {
    const invite = parseInvite(outlook("20261216T140000", "20261216T150000"))!;
    const reply = buildInviteReply(invite, "me@example.com", "ACCEPTED", {
      now,
      note: "See you there; bringing numbers, too.",
    });
    expect(reply.split("\r\n").every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
    expect(reply).toContain("DTSTAMP:20261214T170000Z\r\n");
    expect(reply).toContain('ORGANIZER;CN="Ortiz, Dana":mailto:dana@example.com\r\n');
    expect(reply).toContain("COMMENT:See you there\\; bringing numbers\\, too.\r\n");
    const parsed = parseInvite(reply)!;
    expect(parsed).toMatchObject({
      method: "REPLY",
      uid: invite.uid,
      sequence: 2,
      start: invite.start,
      end: invite.end,
      attendees: [{ name: "Me", email: "me@example.com", partstat: "ACCEPTED" }],
    });
  });

  it("proposes another time as a COUNTER", () => {
    const invite = parseInvite(GOOGLE)!;
    const proposed = { start: "2026-12-15T18:00:00.000Z", end: "2026-12-15T18:30:00.000Z" };
    const counter = parseInvite(buildInviteCounter(invite, "me@example.com", proposed, { now }))!;
    expect(counter).toMatchObject({ method: "COUNTER", uid: invite.uid, ...proposed });
  });
});
