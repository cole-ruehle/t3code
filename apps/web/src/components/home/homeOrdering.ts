import type { ItemKind, ItemSummary } from "@t3tools/contracts";

type HomeItem = Pick<ItemSummary, "kind" | "status" | "createdAt" | "updatedAt" | "snoozedUntil">;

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

const byNeed = (left: HomeItem, right: HomeItem) =>
  KIND_URGENCY[left.kind] - KIND_URGENCY[right.kind] ||
  Date.parse(left.createdAt) - Date.parse(right.createdAt);

const byRecent = (left: HomeItem, right: HomeItem) =>
  Date.parse(right.updatedAt) - Date.parse(left.updatedAt);

const byWake = (left: HomeItem, right: HomeItem) =>
  Date.parse(left.snoozedUntil ?? left.updatedAt) -
  Date.parse(right.snoozedUntil ?? right.updatedAt);

/**
 * Home's sections. Needs you waits longest first within a kind, so nothing sinks. Handled starts
 * when I last left, or a day ago when the server can't say.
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
      case "done":
        if (Date.parse(item.updatedAt) > handledSince) handled.push(item);
        break;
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
