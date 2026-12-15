import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useEffect, useEffectEvent } from "react";

import { isCommandPaletteOpen } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import { resolveShortcutCommand } from "~/keybindings";
import { isTerminalFocused } from "~/lib/terminalFocus";
import { usePanelAnimationSettings, usePanelPresence } from "~/panelAnimations";
import {
  HOME_PANEL_REF,
  selectSelectedRightPanelSurface,
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { isRightPanelShortcutBlockedByContextMenu } from "~/shortcuts/rightPanelShortcuts";
import { primaryServerKeybindingsAtom } from "~/state/server";
import { TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR } from "../chat/composerFocusRedirect";
import { ItemPanel } from "../item/ItemPanel";
import { RightPanelTabs } from "../RightPanelTabs";

const EMPTY_SET: ReadonlySet<string> = new Set();
const EMPTY_RECORD = {} as const;
const EMPTY_MAP = new Map<string, string>();
const noop = () => undefined;

function getShortcutContext() {
  return {
    terminalFocus: isTerminalFocused(),
    terminalOpen: false,
    previewFocus: false,
    previewOpen: false,
    modelPickerOpen: false,
    isWeb: !isElectron,
    isDesktop: isElectron,
  };
}

export function useHomePanelState() {
  return useRightPanelStore((state) =>
    selectThreadRightPanelState(state.byThreadKey, HOME_PANEL_REF),
  );
}

export function toggleHomePanel() {
  const store = useRightPanelStore.getState();
  if (selectThreadRightPanelState(store.byThreadKey, HOME_PANEL_REF).isOpen) {
    store.close(HOME_PANEL_REF);
  } else store.show(HOME_PANEL_REF);
}

/** Home's right panel: the Items opened from Home or the sidebar, as tabs. */
export function HomeItemPanel() {
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const panel = useHomePanelState();
  const selected = useRightPanelStore((state) =>
    selectSelectedRightPanelSurface(state.byThreadKey, HOME_PANEL_REF),
  );
  const { active: animated, durationMs } = usePanelAnimationSettings();
  const presence = usePanelPresence(
    panel.isOpen && selected !== null,
    { activeSurface: selected, surfaces: panel.surfaces },
    animated,
    HOME_PANEL_REF.threadId,
    durationMs,
  );
  const rendered = presence.value?.activeSurface ?? null;
  const closeSurfaces = (surfaces: readonly RightPanelSurface[]) =>
    useRightPanelStore.getState().closeSurfaces(
      HOME_PANEL_REF,
      surfaces.map((surface) => surface.id),
    );

  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || isCommandPaletteOpen() || selected === null) return;
    const command = resolveShortcutCommand(event, keybindings, {
      context: { ...getShortcutContext(), rightPanelOpen: panel.isOpen },
    });
    if (command !== "rightPanel.toggle" && command !== "rightPanel.close") return;
    if (command === "rightPanel.close" && !panel.isOpen) return;
    if (isRightPanelShortcutBlockedByContextMenu(command)) return;
    if (document.querySelector(TYPE_TO_FOCUS_FLOATING_LAYER_SELECTOR) !== null) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat) return;
    if (command === "rightPanel.close") closeSurfaces([selected]);
    else toggleHomePanel();
  });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- subscribes to the document right panel shortcuts
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  if (!presence.present || rendered?.kind !== "item") return null;
  const store = () => useRightPanelStore.getState();
  return (
    <RightPanelTabs
      mode="inline"
      open={panel.isOpen}
      keybindings={keybindings}
      getShortcutContext={getShortcutContext}
      widthStorageKey="t3code:home-panel-width"
      defaultWidth={typeof window === "undefined" ? 480 : Math.floor(window.innerWidth * 0.4)}
      surfaces={presence.value?.surfaces ?? []}
      environmentId={rendered.environmentId as EnvironmentId}
      activeSurfaceId={rendered.id}
      pendingSurfaceIds={EMPTY_SET}
      previewSessions={EMPTY_RECORD}
      desktopByTabId={EMPTY_RECORD}
      terminalLabelsById={EMPTY_MAP}
      onActivate={(surface) => store().activateSurface(HOME_PANEL_REF, surface.id)}
      onCloseSurface={(surface) => closeSurfaces([surface])}
      onCloseSelectedSurfaces={closeSurfaces}
      onCloseOtherSurfaces={(surface) => store().closeOtherSurfaces(HOME_PANEL_REF, surface.id)}
      onCloseSurfacesToRight={(surface) => store().closeSurfacesToRight(HOME_PANEL_REF, surface.id)}
      onCloseAllSurfaces={() => store().closeAllSurfaces(HOME_PANEL_REF)}
      onMoveSurfaces={(surfaceIds, targetId) =>
        store().moveSurfaces(HOME_PANEL_REF, surfaceIds, targetId)
      }
      onCopyFilePath={noop}
      onAddBrowser={noop}
      onAddBrowserInProfile={noop}
      onAddTerminal={noop}
      onAddDiff={noop}
      onAddFiles={noop}
      onAddPullRequest={noop}
      onAddPullRequests={noop}
      onAddDevice={noop}
      browserAvailable={false}
      terminalAvailable={false}
      diffAvailable={false}
      filesAvailable={false}
      pullRequestAvailable={false}
      pullRequestsAvailable={false}
      deviceAvailable={false}
      panelRef={HOME_PANEL_REF}
      renderSurface={(surface) =>
        surface.kind === "item" ? (
          <ItemPanel
            environmentId={surface.environmentId as EnvironmentId}
            itemId={surface.itemId}
          />
        ) : null
      }
    />
  );
}
