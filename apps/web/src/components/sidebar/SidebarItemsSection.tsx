import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { countNeedsYou, partitionHomeItems } from "@t3tools/client-runtime/state/home-ordering";
import type { ThreadId } from "@t3tools/contracts";
import { useLocation, useNavigate } from "@tanstack/react-router";
import * as Schema from "effect/Schema";
import { T, useGT } from "gt-react";
import { HouseIcon, LibraryBigIcon, ZapIcon } from "lucide-react";
import type { ReactNode } from "react";

import { useLocalStorage } from "~/hooks/useLocalStorage";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";
import { useThreadShell } from "~/state/entities";
import { useEnvironmentItems, type EnvironmentItem } from "~/state/workItems";
import { textDirection } from "~/textDirection";
import { buildThreadRouteParams, isThreadRoutePathname } from "~/threadRoutes";
import { ItemSourceIcon } from "../home/HomeSection";
import { useOpenItem } from "../item/useOpenItem";
import { CollapsibleSectionHeader } from "../ui/collapsible-section-header";
import { useSidebarMobile } from "../ui/sidebar";

const ITEMS_EXPANDED_KEY = "t3code:sidebar:items-expanded";

const ROW_CLASS =
  "flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-md text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring";

const rowTone = (active: boolean) =>
  active
    ? "bg-sidebar-row-active text-sidebar-foreground"
    : "text-sidebar-foreground hover:bg-sidebar-row-hover";

function useCloseMobileSidebar() {
  const { isMobile, setOpenMobile } = useSidebarMobile();
  return () => {
    if (isMobile) setOpenMobile(false);
  };
}

export function SidebarHomeRow() {
  const gt = useGT();
  const needsYou = countNeedsYou(useEnvironmentItems());
  return (
    <>
      <SidebarNavRow to="/" icon={<HouseIcon />}>
        <T context="the home screen">Home</T>
        {needsYou > 0 ? (
          <span
            className="ms-auto min-w-4.5 rounded-full bg-warning px-1 text-center text-2xs leading-4.5 font-semibold text-white tabular-nums"
            aria-label={gt`${{ count: needsYou }} need you`}
          >
            {needsYou}
          </span>
        ) : null}
      </SidebarNavRow>
      <SidebarNavRow to="/automations" icon={<ZapIcon />}>
        <T>Automations</T>
      </SidebarNavRow>
      <SidebarNavRow to="/library" icon={<LibraryBigIcon />}>
        <T context="sidebar link to what agents remember and saved docs">Library</T>
      </SidebarNavRow>
    </>
  );
}

function SidebarNavRow(props: {
  to: "/" | "/automations" | "/library";
  icon: ReactNode;
  children: ReactNode;
}) {
  const navigate = useNavigate();
  const closeMobile = useCloseMobileSidebar();
  const active = useLocation({ select: (location) => location.pathname === props.to });
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={() => {
        closeMobile();
        void navigate({ to: props.to });
      }}
      className={cn(
        ROW_CLASS,
        "h-8 px-2 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-icon-muted",
        rowTone(active),
      )}
    >
      {props.icon}
      <span className="flex min-w-0 flex-1 items-center gap-2 truncate">{props.children}</span>
    </button>
  );
}

/** Open Items, each a heading over its threads. Items group by their own threads, not thread groups. */
export function SidebarItemsSection() {
  const gt = useGT();
  const items = useEnvironmentItems();
  const [expanded, setExpanded] = useLocalStorage(ITEMS_EXPANDED_KEY, true, Schema.Boolean);
  const { needsYou, inMotion, comingUp } = partitionHomeItems(items, Date.parse(useNowMinute()));
  const open = [...needsYou, ...inMotion, ...comingUp];
  if (open.length === 0) return null;
  return (
    <div className="mx-0.5 flex flex-col gap-px pb-1">
      <CollapsibleSectionHeader
        expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
        accessory={<span className="font-normal tabular-nums">{open.length}</span>}
      >
        {gt({ context: "sidebar section" })`Items`}
      </CollapsibleSectionHeader>
      {expanded ? (
        <ul className="flex flex-col gap-px">
          {open.map((item) => (
            <SidebarItem key={`${item.environmentId}:${item.id}`} item={item} />
          ))}
        </ul>
      ) : null}
    </div>
  );
}

const STATUS_DOT: Partial<Record<EnvironmentItem["status"], string>> = {
  needs_you: "bg-warning",
  triaging: "bg-info",
  working: "bg-info",
};

function SidebarItem({ item }: { item: EnvironmentItem }) {
  const openItem = useOpenItem();
  const closeMobile = useCloseMobileSidebar();
  const dot =
    item.kind === "failed" && item.status === "needs_you" ? "bg-error" : STATUS_DOT[item.status];
  return (
    <li className="flex list-none flex-col gap-px">
      <button
        type="button"
        onClick={() => {
          closeMobile();
          openItem(item);
        }}
        className={cn(ROW_CLASS, "h-8 ps-2 pe-2.5 font-medium", rowTone(false))}
      >
        <ItemSourceIcon source={item.source} />
        <span className="min-w-0 flex-1 truncate" dir={textDirection(item.title)}>
          {item.title}
        </span>
        {dot ? <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dot)} /> : null}
      </button>
      {item.threadIds.map((threadId) => (
        <SidebarItemThread
          key={threadId}
          environmentId={item.environmentId}
          threadId={threadId}
          onNavigate={closeMobile}
        />
      ))}
    </li>
  );
}

function SidebarItemThread(props: {
  environmentId: EnvironmentItem["environmentId"];
  threadId: ThreadId;
  onNavigate: () => void;
}) {
  const navigate = useNavigate();
  const ref = scopeThreadRef(props.environmentId, props.threadId);
  const thread = useThreadShell(ref);
  const active = useLocation({
    select: (location) => isThreadRoutePathname(location.pathname, ref),
  });
  if (thread === null) return null;
  return (
    <button
      type="button"
      aria-current={active ? "page" : undefined}
      onClick={() => {
        props.onNavigate();
        void navigate({ to: "/$environmentId/$threadId", params: buildThreadRouteParams(ref) });
      }}
      className={cn(ROW_CLASS, "h-7 ps-7 pe-2.5 text-sidebar-foreground/80", rowTone(active))}
    >
      <span className="min-w-0 flex-1 truncate" dir={textDirection(thread.title)}>
        {thread.title}
      </span>
    </button>
  );
}
