import * as DateTime from "effect/DateTime";

/** The PARTSTAT values a response sets; attendees may carry others, such as `DELEGATED`. */
export type InviteResponse = "ACCEPTED" | "TENTATIVE" | "DECLINED";

export interface InvitePerson {
  readonly name: string | null;
  readonly email: string;
}

export interface InviteAttendee extends InvitePerson {
  readonly partstat: string;
}

/** One meeting as an iCalendar `text/calendar` part describes it. */
export interface Invite {
  /** `REQUEST`, `CANCEL`, `REPLY`… */
  readonly method: string;
  readonly uid: string;
  readonly sequence: number;
  readonly recurrenceId: string | null;
  readonly recurring: boolean;
  readonly summary: string;
  /** ISO instants; an all-day event starts at UTC midnight of its date. */
  readonly start: string;
  readonly end: string;
  readonly allDay: boolean;
  readonly location: string | null;
  readonly conferenceUrl: string | null;
  readonly organizer: InvitePerson | null;
  readonly attendees: ReadonlyArray<InviteAttendee>;
}

interface ContentLine {
  readonly name: string;
  readonly params: Readonly<Record<string, string>>;
  readonly value: string;
}

const parseLine = (line: string): ContentLine | null => {
  let index = 0;
  const readUntil = (stops: string) => {
    let out = "";
    let quoted = false;
    while (index < line.length) {
      const char = line[index]!;
      if (char === '"') quoted = !quoted;
      else if (!quoted && stops.includes(char)) break;
      else out += char;
      index += 1;
    }
    return out;
  };
  const name = readUntil(";:").toUpperCase();
  const params: Record<string, string> = {};
  while (line[index] === ";") {
    index += 1;
    const key = readUntil("=;:").toUpperCase();
    if (line[index] === "=") {
      index += 1;
      params[key] = readUntil(";:");
    }
  }
  if (line[index] !== ":" || name === "") return null;
  return { name, params, value: line.slice(index + 1) };
};

const unescapeText = (value: string) =>
  value.replace(/\\([\\;,nN])/g, (_, char: string) => (char === "n" || char === "N" ? "\n" : char));

const escapeText = (value: string) => value.replace(/[\\;,]/g, "\\$&").replace(/\r?\n/g, "\\n");

const mailto = (value: string) =>
  value
    .replace(/^mailto:/i, "")
    .trim()
    .toLowerCase();

const personOf = (line: ContentLine): InvitePerson => ({
  name: line.params["CN"]?.trim() || null,
  email: mailto(line.value),
});

interface Observance {
  /** Local wall time of the first onset, as UTC-shaped milliseconds. */
  readonly start: number;
  readonly offsetMinutes: number;
  readonly rule: { readonly month: number; readonly nth: number; readonly weekday: number } | null;
}

const WEEKDAYS = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

const parseOffset = (value: string) => {
  const match = /^([+-])(\d{2})(\d{2})/.exec(value.trim());
  if (match === null) return 0;
  const minutes = Number(match[2]) * 60 + Number(match[3]);
  return match[1] === "-" ? -minutes : minutes;
};

/** Wall-clock fields as UTC-shaped milliseconds, or null when malformed. */
const parseWallTime = (value: string) => {
  const match = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?)?/.exec(value.trim());
  if (match === null) return null;
  return Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4] ?? 0),
    Number(match[5] ?? 0),
    Number(match[6] ?? 0),
  );
};

const parseRule = (value: string | undefined): Observance["rule"] => {
  if (value === undefined) return null;
  const parts = Object.fromEntries(
    value.split(";").map((part) => part.split("=") as [string, string]),
  );
  const day = /^([+-]?\d)?([A-Z]{2})$/.exec(parts["BYDAY"] ?? "");
  const month = Number(parts["BYMONTH"]);
  if (day === null || !month) return null;
  return { month, nth: Number(day[1] ?? 1), weekday: WEEKDAYS.indexOf(day[2]!) };
};

const partsOf = (ms: number) => DateTime.toPartsUtc(DateTime.makeUnsafe(ms));

// The day of `month` in `year` that is the nth (or, negative, nth-from-last) `weekday`.
const nthWeekday = (year: number, month: number, nth: number, weekday: number) => {
  if (nth > 0) {
    const first = partsOf(Date.UTC(year, month - 1, 1)).weekDay;
    return 1 + ((weekday - first + 7) % 7) + (nth - 1) * 7;
  }
  const last = partsOf(Date.UTC(year, month, 0));
  return last.day - ((last.weekDay - weekday + 7) % 7) + (nth + 1) * 7;
};

const onsetIn = (observance: Observance, year: number) => {
  if (observance.rule === null) return observance.start;
  const time = partsOf(observance.start);
  return Date.UTC(
    year,
    observance.rule.month - 1,
    nthWeekday(year, observance.rule.month, observance.rule.nth, observance.rule.weekday),
    time.hour,
    time.minute,
  );
};

// A VTIMEZONE's offset at a wall time: the observance whose latest onset came last.
const vtimezoneOffset = (observances: ReadonlyArray<Observance>, wall: number) => {
  const { year } = partsOf(wall);
  let best: { onset: number; offset: number } | null = null;
  for (const observance of observances) {
    for (const onset of [onsetIn(observance, year), onsetIn(observance, year - 1)]) {
      if (onset <= wall && onset >= observance.start && (best === null || onset > best.onset)) {
        best = { onset, offset: observance.offsetMinutes };
      }
    }
  }
  return best?.offset ?? observances[0]?.offsetMinutes ?? 0;
};

const ianaOffset = (zone: string, instant: number) => {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    }).formatToParts(instant);
    const part = (type: Intl.DateTimeFormatPartTypes) =>
      Number(parts.find((entry) => entry.type === type)?.value);
    const wall = Date.UTC(
      part("year"),
      part("month") - 1,
      part("day"),
      part("hour"),
      part("minute"),
      part("second"),
    );
    return Math.round((wall - instant) / 60_000);
  } catch {
    return null;
  }
};

const toInstant = (
  line: ContentLine | undefined,
  zones: ReadonlyMap<string, ReadonlyArray<Observance>>,
) => {
  if (line === undefined) return null;
  const wall = parseWallTime(line.value);
  if (wall === null) return null;
  const allDay = line.params["VALUE"] === "DATE" || !line.value.includes("T");
  if (allDay || line.value.trim().endsWith("Z")) return { at: wall, allDay };
  const zone = line.params["TZID"];
  if (zone === undefined) return { at: wall, allDay };
  // IANA names resolve through Intl; Outlook's Windows names ("Eastern Standard Time") need the VTIMEZONE.
  const first = ianaOffset(zone, wall);
  if (first !== null) {
    const guess = wall - first * 60_000;
    return { at: wall - (ianaOffset(zone, guess) ?? first) * 60_000, allDay };
  }
  const observances = zones.get(zone);
  return {
    at: observances === undefined ? wall : wall - vtimezoneOffset(observances, wall) * 60_000,
    allDay,
  };
};

const CONFERENCE_PROPERTIES = [
  "X-GOOGLE-CONFERENCE",
  "X-MICROSOFT-SKYPETEAMSMEETINGURL",
  "X-MICROSOFT-ONLINEMEETINGCONFLINK",
];
const CONFERENCE_URL =
  /https:\/\/[^\s<>"]*(?:meet\.google\.com|zoom\.us|teams\.microsoft\.com|teams\.live\.com|webex\.com)[^\s<>"]*/i;

const isoOf = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

/** The meeting in an iCalendar text, or null when it holds no event with a UID and start. */
export const parseInvite = (ics: string): Invite | null => {
  const lines = ics
    .replace(/\r?\n[ \t]/g, "")
    .split(/\r?\n/)
    .map(parseLine)
    .filter((line): line is ContentLine => line !== null);
  let method = "REQUEST";
  const events: Array<Array<ContentLine>> = [];
  const zones = new Map<string, Array<Observance>>();
  const stack: Array<string> = [];
  let event: Array<ContentLine> = [];
  let zoneId: string | null = null;
  let observance: Array<ContentLine> = [];
  for (const line of lines) {
    if (line.name === "BEGIN") {
      const component = line.value.trim().toUpperCase();
      stack.push(component);
      if (component === "VEVENT") event = [];
      if (component === "STANDARD" || component === "DAYLIGHT") observance = [];
      continue;
    }
    if (line.name === "END") {
      const component = stack.pop();
      if (component === "VEVENT") events.push(event);
      if ((component === "STANDARD" || component === "DAYLIGHT") && zoneId !== null) {
        const find = (name: string) => observance.find((entry) => entry.name === name);
        zones.set(zoneId, [
          ...(zones.get(zoneId) ?? []),
          {
            start: parseWallTime(find("DTSTART")?.value ?? "") ?? 0,
            offsetMinutes: parseOffset(find("TZOFFSETTO")?.value ?? ""),
            rule: parseRule(find("RRULE")?.value),
          },
        ]);
      }
      continue;
    }
    const inside = stack.at(-1);
    if (inside === "VCALENDAR" && line.name === "METHOD") method = line.value.trim().toUpperCase();
    else if (inside === "VEVENT") event.push(line);
    else if (inside === "VTIMEZONE" && line.name === "TZID") zoneId = line.value.trim();
    else if (inside === "STANDARD" || inside === "DAYLIGHT") observance.push(line);
  }

  // A series' exceptions follow it as extra VEVENTs with a RECURRENCE-ID; the master comes first.
  const chosen =
    events.find((entry) => !entry.some((line) => line.name === "RECURRENCE-ID")) ?? events[0];
  if (chosen === undefined) return null;
  const find = (name: string) => chosen.find((line) => line.name === name);
  const text = (name: string) => {
    const value = find(name)?.value;
    return value === undefined ? null : unescapeText(value).trim() || null;
  };
  const uid = find("UID")?.value.trim();
  const start = toInstant(find("DTSTART"), zones);
  if (!uid || start === null) return null;
  const end = toInstant(find("DTEND"), zones);
  const duration = find("DURATION")?.value;
  const endAt =
    end?.at ??
    start.at + (duration === undefined ? (start.allDay ? 86_400_000 : 0) : parseDuration(duration));
  const organizer = find("ORGANIZER");
  const location = text("LOCATION");
  const conferenceUrl =
    CONFERENCE_PROPERTIES.map((name) => find(name)?.value.trim()).find(Boolean) ??
    CONFERENCE_URL.exec(`${location ?? ""} ${text("DESCRIPTION") ?? ""}`)?.[0] ??
    null;
  return {
    method,
    uid,
    sequence: Number(find("SEQUENCE")?.value ?? 0) || 0,
    recurrenceId: find("RECURRENCE-ID")?.value.trim() ?? null,
    recurring: find("RRULE") !== undefined,
    summary: text("SUMMARY") ?? "",
    start: isoOf(start.at),
    end: isoOf(endAt),
    allDay: start.allDay,
    location,
    conferenceUrl,
    organizer: organizer === undefined ? null : personOf(organizer),
    attendees: chosen
      .filter((line) => line.name === "ATTENDEE")
      .map((line) => ({
        ...personOf(line),
        partstat: (line.params["PARTSTAT"] ?? "NEEDS-ACTION").toUpperCase(),
      })),
  };
};

const parseDuration = (value: string) => {
  const match = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
    value.trim(),
  );
  if (match === null) return 0;
  const [weeks, days, hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  return ((((weeks! * 7 + days!) * 24 + hours!) * 60 + minutes!) * 60 + seconds!) * 1000;
};

/** My PARTSTAT in the invite, `NEEDS-ACTION` when I'm not listed by this address. */
export const partstatOf = (invite: Invite, me: string) =>
  invite.attendees.find((attendee) => attendee.email === me.toLowerCase())?.partstat ??
  "NEEDS-ACTION";

const utcStamp = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const dateStamp = (iso: string) => iso.slice(0, 10).replace(/-/g, "");

const quoteParam = (value: string) => `"${value.replace(/"/g, "'")}"`;

// RFC 5545 folds lines longer than 75 octets.
const fold = (line: string) => {
  const out: Array<string> = [];
  let current = "";
  for (const char of line) {
    if (Buffer.byteLength(current + char) > (out.length === 0 ? 75 : 74)) {
      out.push(current);
      current = "";
    }
    current += char;
  }
  return [...out, current].join("\r\n ");
};

const personLine = (name: string, person: InvitePerson, params: ReadonlyArray<string> = []) =>
  [name, ...(person.name === null ? [] : [`CN=${quoteParam(person.name)}`]), ...params].join(";") +
  `:mailto:${person.email}`;

const response = (input: {
  readonly method: "REPLY" | "COUNTER";
  readonly invite: Invite;
  readonly me: string;
  readonly partstat: string;
  readonly start: string;
  readonly end: string;
  readonly now: string;
  readonly note?: string | undefined;
}) => {
  const { invite } = input;
  const mine = invite.attendees.find((attendee) => attendee.email === input.me.toLowerCase());
  const time = (name: string, iso: string) =>
    invite.allDay ? `${name};VALUE=DATE:${dateStamp(iso)}` : `${name}:${utcStamp(iso)}`;
  const note = input.note?.trim();
  const lines = [
    "BEGIN:VCALENDAR",
    "PRODID:-//T3 Code//Invites//EN",
    "VERSION:2.0",
    "CALSCALE:GREGORIAN",
    `METHOD:${input.method}`,
    "BEGIN:VEVENT",
    `UID:${invite.uid}`,
    ...(invite.recurrenceId === null ? [] : [`RECURRENCE-ID:${invite.recurrenceId}`]),
    `SEQUENCE:${invite.sequence}`,
    `DTSTAMP:${utcStamp(input.now)}`,
    time("DTSTART", input.start),
    time("DTEND", input.end),
    `SUMMARY:${escapeText(invite.summary)}`,
    ...(invite.organizer === null ? [] : [personLine("ORGANIZER", invite.organizer)]),
    personLine("ATTENDEE", { name: mine?.name ?? null, email: input.me.toLowerCase() }, [
      `PARTSTAT=${input.partstat}`,
    ]),
    ...(note ? [`COMMENT:${escapeText(note)}`] : []),
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
};

/** A `METHOD:REPLY` answering `invite` as `me`, so the organizer's calendar shows my answer. */
export const buildInviteReply = (
  invite: Invite,
  me: string,
  partstat: InviteResponse,
  options: { readonly now: string; readonly note?: string | undefined },
) =>
  response({
    method: "REPLY",
    invite,
    me,
    partstat,
    start: invite.start,
    end: invite.end,
    ...options,
  });

/** A `METHOD:COUNTER` proposing another time; calendars that support it offer the organizer to accept. */
export const buildInviteCounter = (
  invite: Invite,
  me: string,
  proposed: { readonly start: string; readonly end: string },
  options: { readonly now: string; readonly note?: string | undefined },
) =>
  response({
    method: "COUNTER",
    invite,
    me,
    partstat: "TENTATIVE",
    ...proposed,
    ...options,
  });
