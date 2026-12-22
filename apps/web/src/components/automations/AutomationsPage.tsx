import { T, useGT } from "gt-react";
import { useState, type ReactNode } from "react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { PermissionRulesTable } from "./PermissionRulesTable";
import { EmailSourceCard } from "./EmailSourceCard";
import { SlackSourceCard } from "./SlackSourceCard";
import { TriageRulesCard } from "./TriageRulesCard";

type AutomationsTab = "sources" | "rules";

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

/** Where work comes from and what agents may do on their own; schedules join later. */
export function AutomationsPage() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();
  const [tab, setTab] = useState<AutomationsTab>("sources");

  return (
    <SidebarInset
      {...workspaceAreaProps("automations", 1, gt`Automations`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader electron={isElectron} className="bg-background">
        <WorkspaceBreadcrumb ariaLabel={gt`Automations breadcrumb`}>
          <WorkspaceBreadcrumbItem current>
            <h1 className="truncate">
              <T>Automations</T>
            </h1>
          </WorkspaceBreadcrumbItem>
        </WorkspaceBreadcrumb>
      </WorkspacePageHeader>
      <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
        <WorkspacePageContainer className="gap-5">
          <div role="tablist" aria-label={gt`Automations sections`} className="flex gap-1 border-b">
            <Tab selected={tab === "sources"} onSelect={() => setTab("sources")}>
              <T context="tab: where automations take work in from, such as Slack">Sources</T>
            </Tab>
            <Tab selected={tab === "rules"} onSelect={() => setTab("rules")}>
              <T context="tab: automation rules">Rules</T>
            </Tab>
          </div>
          {environmentId === null ? null : tab === "sources" ? (
            <>
              <SlackSourceCard environmentId={environmentId} />
              <EmailSourceCard environmentId={environmentId} />
              <TriageRulesCard environmentId={environmentId} />
            </>
          ) : (
            <PermissionRulesTable environmentId={environmentId} />
          )}
        </WorkspacePageContainer>
      </div>
    </SidebarInset>
  );
}
