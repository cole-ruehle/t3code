import { useLocation, useNavigate, useParams } from "@tanstack/react-router";

import { HOME_PANEL_REF, useRightPanelStore } from "~/rightPanelStore";
import type { EnvironmentItem } from "~/state/workItems";
import { resolveThreadRouteTarget } from "~/threadRoutes";

/** Opens an Item as a right-panel tab beside the open thread, or beside Home. */
export function useOpenItem() {
  const navigate = useNavigate();
  const target = resolveThreadRouteTarget(useParams({ strict: false }));
  const onHome = useLocation({ select: (location) => location.pathname === "/" });
  return (item: Pick<EnvironmentItem, "environmentId" | "id" | "title">) => {
    const surface = { environmentId: item.environmentId, itemId: item.id, title: item.title };
    if (target?.kind === "server") {
      useRightPanelStore.getState().openItem(target.threadRef, surface);
      return;
    }
    useRightPanelStore.getState().openItem(HOME_PANEL_REF, surface);
    if (!onHome) void navigate({ to: "/" });
  };
}
