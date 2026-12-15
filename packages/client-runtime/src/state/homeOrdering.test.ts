// oxlint-disable effecttsgo/global-date -- Fixtures build ISO timestamps relative to a fixed now.
import type { ItemKind, ItemStatus } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { partitionHomeItems } from "./homeOrdering.ts";

const NOW = Date.parse("2026-12-13T12:00:00.000Z");

const meeting = (id: string, start: string, partstat: "ACCEPTED" | "DECLINED") => ({
  ...item(id, "invite", "done", 7 * 24 * 60),
  externalRef: {
    type: "email" as const,
    account: "me@example.com",
    threadId: id,
    invite: { uid: id, start, end: start, partstat },
  },
});

const item = (id: string, kind: ItemKind, status: ItemStatus, minutesAgo: number) => {
  const at = new Date(NOW - minutesAgo * 60_000).toISOString();
  return { id, kind, status, createdAt: at, updatedAt: at, snoozedUntil: null };
};

describe("partitionHomeItems", () => {
  it("orders Needs you by kind urgency, then oldest first", () => {
    const { needsYou } = partitionHomeItems(
      [
        item("new-reply", "reply", "needs_you", 1),
        item("failed", "failed", "needs_you", 5),
        item("old-invite", "invite", "needs_you", 30),
        item("decision", "decision", "needs_you", 2),
        item("review", "permission_review", "needs_you", 0),
      ],
      NOW,
    );
    expect(needsYou.map((entry) => entry.id)).toEqual([
      "review",
      "decision",
      "failed",
      "old-invite",
      "new-reply",
    ]);
  });

  it("sorts the other sections and leaves old or set-aside Items out", () => {
    const sections = partitionHomeItems(
      [
        item("working", "task", "working", 1),
        item("triaging", "reply", "triaging", 0),
        { ...item("later", "reply", "snoozed", 0), snoozedUntil: "2026-12-14T09:00:00.000Z" },
        { ...item("sooner", "reply", "snoozed", 0), snoozedUntil: "2026-12-13T15:00:00.000Z" },
        item("done-today", "task", "done", 60),
        item("done-last-week", "task", "done", 7 * 24 * 60),
        item("dismissed", "reply", "dismissed", 1),
        meeting("meeting", "2026-12-13T13:00:00.000Z", "ACCEPTED"),
        meeting("declined", "2026-12-13T14:00:00.000Z", "DECLINED"),
        meeting("next-week", "2026-12-20T13:00:00.000Z", "ACCEPTED"),
      ],
      NOW,
    );
    expect(sections.inMotion.map((entry) => entry.id)).toEqual(["triaging", "working"]);
    expect(sections.comingUp.map((entry) => entry.id)).toEqual(["meeting", "sooner", "later"]);
    expect(sections.handled.map((entry) => entry.id)).toEqual(["done-today"]);
  });
});
