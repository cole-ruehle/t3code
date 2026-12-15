import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { getRouteApi } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { formatBytes } from "~/lib/formatBytes";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { libraryEnvironment } from "~/state/library";
import { useEnvironmentQuery } from "~/state/query";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { healthCount, LibraryHealthTab } from "./LibraryHealthTab";
import { LibrarySearchTab } from "./LibrarySearchTab";
import { formatTokens, LibraryStoredTab } from "./LibraryStoredTab";

type LibraryTab = "search" | "stored" | "health";

const NO_INPUT = {};
const route = getRouteApi("/_chat/library");

function Tab(props: { selected: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={props.selected}
      onClick={props.onSelect}
      className={
        props.selected
          ? "-mb-px border-b-2 border-foreground px-2 pb-2 text-sm font-medium"
          : "-mb-px border-b-2 border-transparent px-2 pb-2 text-sm text-muted-foreground hover:text-foreground"
      }
    >
      {props.children}
    </button>
  );
}

function Stat(props: { value: string; label: string }) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg border bg-card/40 px-3 py-2">
      <span className="truncate text-base font-medium tabular-nums">{props.value}</span>
      <span className="truncate text-xs text-muted-foreground">{props.label}</span>
    </div>
  );
}

/** What agents remember and the docs they saved: search it, see its size, and keep it tidy. */
export function LibraryPage() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  return (
    <SidebarInset
      {...workspaceAreaProps("library", 1, gt`Library`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="bg-background">
        <WorkspaceBreadcrumb ariaLabel={gt`Library breadcrumb`}>
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">
              <T context="page title: what agents remember and saved docs">Library</T>
            </h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      </WorkspacePageHeader>
      <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
        <WorkspacePageContainer className="gap-5">
          {environmentId === null ? null : <LibraryContent environmentId={environmentId} />}
        </WorkspacePageContainer>
      </div>
    </SidebarInset>
  );
}

function LibraryContent(props: { environmentId: EnvironmentId }) {
  const { environmentId } = props;
  const gt = useGT();
  const search = route.useSearch();
  const [tab, setTab] = useState<LibraryTab>("search");
  const canEdit = useAtomValue(libraryEnvironment.act.permissionAtom(environmentId));
  const stats = useEnvironmentQuery(
    libraryEnvironment.stats({ environmentId, input: NO_INPUT }),
  ).data;
  const health = useEnvironmentQuery(
    libraryEnvironment.health({ environmentId, input: NO_INPUT }),
  ).data;
  const collections = (stats?.collections ?? []).flatMap((collection) =>
    collection.name === null ? [] : [collection.name],
  );
  const issues = healthCount(health);

  return (
    <>
      {stats === null ? null : (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Stat value={String(stats.references)} label={gt`references`} />
          <Stat value={String(stats.memories)} label={gt`memories`} />
          <Stat value={String(stats.chunks)} label={gt`passages`} />
          <Stat value={formatBytes(stats.bytes)} label={gt`on disk`} />
          <Stat value={formatTokens(stats.tokens)} label={gt`tokens stored`} />
          <Stat
            value={stats.model.id}
            label={
              stats.model.state === "ready"
                ? gt`local embedder`
                : stats.pendingEmbeddings > 0
                  ? gt`embedder ${{ state: stats.model.state }} · ${{ count: stats.pendingEmbeddings }} waiting`
                  : gt`embedder ${{ state: stats.model.state }}`
            }
          />
        </div>
      )}
      <div role="tablist" aria-label={gt`Library sections`} className="flex gap-1 border-b">
        <Tab selected={tab === "search"} onSelect={() => setTab("search")}>
          <T context="tab: search the library">Search</T>
        </Tab>
        <Tab selected={tab === "stored"} onSelect={() => setTab("stored")}>
          <T context="tab: what the library holds, by collection">What's stored</T>
        </Tab>
        <Tab selected={tab === "health"} onSelect={() => setTab("health")}>
          {issues === 0
            ? gt({ context: "tab: entries that may need tending" })`Health`
            : gt({
                context: "tab: entries that may need tending, with a count",
              })`Health · ${{ count: issues }}`}
        </Tab>
      </div>
      {tab === "search" ? (
        <LibrarySearchTab
          environmentId={environmentId}
          collections={collections}
          initialQuery={search.q ?? ""}
          highlightId={search.entry ?? null}
          canEdit={canEdit}
        />
      ) : tab === "stored" ? (
        <LibraryStoredTab environmentId={environmentId} stats={stats} canEdit={canEdit} />
      ) : (
        <LibraryHealthTab
          environmentId={environmentId}
          health={health}
          collections={collections}
          canEdit={canEdit}
        />
      )}
    </>
  );
}
