import type { ItemKind, ItemSummary } from "@t3tools/contracts";

type HomeItem = Pick<
  ItemSummary,
  "kind" | "status" | "createdAt" | "updatedAt" | "snoozedUntil"
> & {
  readonly externalRef?: ItemSummary["externalRef"];
};

// Spec §5: a permission review first, then decisions blocking an agent, failures, then the rest.
const KIND_URGENCY: Record<ItemKind, number> = {
  permission_review: 0,
  decision: 1,
  failed: 2,
  reply: 3,
  invite: 3,
  task: 4,
  digest: 5,
};

const HANDLED_WINDOW_MS = 24 * 60 * 60 * 1000;
const COMING_UP_INVITE_MS = 48 * 60 * 60 * 1000;

/** An invite's meeting, when I accepted it and the organizer hasn't cancelled it. */
export function acceptedMeeting(item: Pick<HomeItem, "kind" | "externalRef">) {
  const invite = item.externalRef?.type === "email" ? item.externalRef.invite : undefined;
  return item.kind === "invite" && invite?.partstat === "ACCEPTED" && !invite.cancelled
    ? invite
    : undefined;
}

const byNeed = (left: HomeItem, right: HomeItem) =>
  KIND_URGENCY[left.kind] - KIND_URGENCY[right.kind] ||
  Date.parse(left.createdAt) - Date.parse(right.createdAt);

const byRecent = (left: HomeItem, right: HomeItem) =>
  Date.parse(right.updatedAt) - Date.parse(left.updatedAt);

const comingAt = (item: HomeItem) =>
  Date.parse(acceptedMeeting(item)?.start ?? item.snoozedUntil ?? item.updatedAt);

const byWake = (left: HomeItem, right: HomeItem) => comingAt(left) - comingAt(right);

/**
 * Home's sections. Needs you waits longest first within a kind, so nothing sinks. Handled starts
 * when I last left, or a day ago when the server can't say. Coming up holds snoozed Items and the
 * meetings I accepted in the next two days.
 */
export function partitionHomeItems<Item extends HomeItem>(
  items: ReadonlyArray<Item>,
  now: number,
  handledSince = now - HANDLED_WINDOW_MS,
) {
  const needsYou: Item[] = [];
  const inMotion: Item[] = [];
  const comingUp: Item[] = [];
  const handled: Item[] = [];
  for (const item of items) {
    switch (item.status) {
      case "needs_you":
        needsYou.push(item);
        break;
      case "triaging":
      case "working":
        inMotion.push(item);
        break;
      case "snoozed":
        comingUp.push(item);
        break;
      case "done": {
        if (Date.parse(item.updatedAt) > handledSince) handled.push(item);
        const meeting = acceptedMeeting(item);
        if (
          meeting !== undefined &&
          Date.parse(meeting.end) > now &&
          Date.parse(meeting.start) < now + COMING_UP_INVITE_MS
        ) {
          comingUp.push(item);
        }
        break;
      }
      case "dismissed":
      case "dropped":
        break;
    }
  }
  return {
    needsYou: needsYou.sort(byNeed),
    inMotion: inMotion.sort(byRecent),
    comingUp: comingUp.sort(byWake),
    handled: handled.sort(byRecent),
  };
}

export function countNeedsYou(items: ReadonlyArray<Pick<ItemSummary, "status">>): number {
  return items.filter((item) => item.status === "needs_you").length;
}
