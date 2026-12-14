import { T, useGT } from "gt-react";

import { isElectron } from "~/env";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { usePrimaryEnvironmentId } from "~/state/environments";
import { SidebarInset } from "../ui/sidebar";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { PermissionRulesTable } from "./PermissionRulesTable";

/** What agents may do on their own here. Rules only for now; sources and schedules join later. */
export function AutomationsPage() {
  const gt = useGT();
  const environmentId = usePrimaryEnvironmentId();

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
            <span
              role="tab"
              aria-selected
              className="-mb-px border-b-2 border-foreground px-2 pb-2 text-sm font-medium"
            >
              <T context="tab: automation rules">Rules</T>
            </span>
          </div>
          {environmentId === null ? null : <PermissionRulesTable environmentId={environmentId} />}
        </WorkspacePageContainer>
      </div>
    </SidebarInset>
  );
}
