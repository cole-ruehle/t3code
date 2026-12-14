import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { ItemKind, ItemSource, ItemSummary } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { msg, useMessages, type Msg } from "gt-react";
import {
  BotIcon,
  CalendarClockIcon,
  HashIcon,
  MailIcon,
  UserIcon,
  WorkflowIcon,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { cn } from "~/lib/utils";
import type { EnvironmentItem } from "~/state/workItems";
import { buildThreadRouteParams } from "~/threadRoutes";
import { Badge } from "../ui/badge";

const SOURCE_ICONS: Record<ItemSource, LucideIcon> = {
  me: UserIcon,
  slack: HashIcon,
  email: MailIcon,
  schedule: CalendarClockIcon,
  workflow: WorkflowIcon,
  agent: BotIcon,
};

const KIND_BADGES: Record<
  ItemKind,
  { readonly label: string | Msg; readonly variant: "warning" | "error" | "info" | "secondary" }
> = {
  permission_review: { label: msg("Permission review"), variant: "warning" },
  decision: { label: msg({ context: "item kind" })`Decision`, variant: "warning" },
  failed: { label: msg({ context: "item kind" })`Failed`, variant: "error" },
  invite: { label: msg({ context: "item kind, a meeting invite" })`Invite`, variant: "info" },
  reply: { label: msg({ context: "item kind, a message to answer" })`Reply`, variant: "secondary" },
  task: { label: msg({ context: "item kind" })`Task`, variant: "secondary" },
  digest: { label: msg({ context: "item kind" })`Digest`, variant: "secondary" },
};

const DRAFT_LABEL = msg({ context: "item kind, a drafted reply" })`Draft`;

export function ItemSourceIcon({ source, className }: { source: ItemSource; className?: string }) {
  const Icon = SOURCE_ICONS[source];
  return <Icon aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
}

export function ItemKindBadge({ item }: { item: Pick<ItemSummary, "kind" | "hasDraft"> }) {
  const resolve = useMessages();
  const badge = KIND_BADGES[item.kind];
  return (
    <Badge variant={badge.variant} size="sm">
      {resolve(item.kind === "reply" && item.hasDraft ? DRAFT_LABEL : badge.label)}
    </Badge>
  );
}

/** Opens an Item's primary thread; the Item panel replaces this. */
export function useOpenItem() {
  const navigate = useNavigate();
  return (item: EnvironmentItem) => {
    const [threadId] = item.threadIds;
    if (threadId === undefined) return;
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(item.environmentId, threadId)),
    });
  };
}

export function HomeSection({
  title,
  aside,
  children,
}: {
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h2 className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
        {title}
        {aside}
      </h2>
      <div className="overflow-hidden rounded-xl border bg-card/40 shadow-xs/5">{children}</div>
    </section>
  );
}

export function HomeSectionEmpty({ children }: { children: ReactNode }) {
  return <p className="px-3 py-2.5 text-sm text-muted-foreground">{children}</p>;
}

export function HomeItemLine({
  item,
  onOpen,
  trailing,
}: {
  item: EnvironmentItem;
  onOpen: (item: EnvironmentItem) => void;
  trailing?: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={() => onOpen(item)}
      aria-disabled={item.threadIds.length === 0}
      className="flex w-full min-w-0 items-center gap-2 px-3 py-2 text-left text-sm not-first:border-t hover:bg-accent focus-visible:bg-accent focus-visible:outline-none aria-disabled:cursor-default aria-disabled:hover:bg-transparent"
    >
      <ItemSourceIcon source={item.source} />
      <span className="min-w-0 flex-1 truncate">{item.title}</span>
      {trailing}
    </button>
  );
}
