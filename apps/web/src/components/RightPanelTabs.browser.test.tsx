import "~/index.css";

import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { DEFAULT_RESOLVED_KEYBINDINGS } from "@t3tools/shared/keybindings";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { InputGroup, InputGroupAddon, InputGroupInput } from "~/components/ui/input-group";
import { useState } from "react";

import {
  openAddMenu,
  selectThreadRightPanelState,
  useRightPanelStore,
  type RightPanelSurface,
} from "~/rightPanelStore";
import { act, render } from "../../test/render";
import { RightPanelTabs, type RightPanelTabsProps } from "./RightPanelTabs";
import { subscribePreviewAction } from "./preview/previewActionBus";

const navigateHistory = vi.hoisted(() => vi.fn());
const showContextMenu = vi.hoisted(() => vi.fn());
vi.mock("../navigationHistory", () => ({ canNavigateHistory: () => true, navigateHistory }));
vi.mock(import("../localApi"), async (original) => ({
  ...(await original()),
  readLocalApi: () => ({ contextMenu: { show: showContextMenu } }) as never,
}));

const SIDE_CHAT_TITLE = "مراجعة صفحة الإعدادات قبل إطلاق النسخة الجديدة (v2)";
vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  useQuietThreadShell: ((ref: { readonly threadId: string } | null) =>
    ref?.threadId === "side-chat-1"
      ? { title: SIDE_CHAT_TITLE, lineage: { sideChat: true }, runtime: null }
      : null) as never,
}));

const BROWSER_SURFACE: RightPanelSurface = {
  id: "browser:tab-1",
  kind: "preview",
  resourceId: "tab-1",
};
const DIFF_SURFACE: RightPanelSurface = { id: "diff", kind: "diff" };

function panel(
  activeSurface: RightPanelSurface,
  surfaces: RightPanelSurface[] = [BROWSER_SURFACE, DIFF_SURFACE],
) {
  const noop = () => {};
  const props: RightPanelTabsProps = {
    mode: "inline",
    keybindings: [],
    getShortcutContext: () => ({
      terminalFocus: false,
      terminalOpen: false,
      previewFocus: false,
      previewOpen: true,
      isWeb: true,
      isDesktop: false,
    }),
    surfaces,
    environmentId: EnvironmentId.make("environment-local"),
    activeSurfaceId: activeSurface.id,
    pendingSurfaceIds: new Set(),
    previewSessions: {},
    desktopByTabId: {},
    terminalLabelsById: new Map(),
    onActivate: noop,
    onCloseSurface: noop,
    onCloseSelectedSurfaces: noop,
    onCloseOtherSurfaces: noop,
    onCloseSurfacesToRight: noop,
    onCloseAllSurfaces: noop,
    onCopyFilePath: noop,
    onAddBrowser: noop,
    onAddBrowserInProfile: noop,
    onAddTerminal: noop,
    onAddDiff: noop,
    onAddFiles: noop,
    onAddPullRequest: noop,
    onAddPullRequests: noop,
    onAddDevice: noop,
    browserAvailable: true,
    terminalAvailable: true,
    diffAvailable: true,
    filesAvailable: true,
    pullRequestAvailable: true,
    pullRequestsAvailable: true,
    deviceAvailable: true,
    renderSurface: () => (
      <div data-testid="surface-content">
        {/* Stands in for ServerBrowserSurface, whose page canvas handles thumb buttons itself. */}
        <canvas data-testid="page-canvas" onMouseUp={(event) => event.preventDefault()} />
        <InputGroup>
          <InputGroupInput aria-label="Address" />
          <InputGroupAddon data-testid="address-addon" align="inline-end" />
        </InputGroup>
      </div>
    ),
  };
  return <RightPanelTabs {...props} />;
}

// Chromium focuses on an uncancelled mousedown and runs history back/forward on an
// uncancelled button 3/4 mouseup.
function releaseThumbButton(
  target: Element,
  button: 3 | 4,
): { focusMoved: boolean; routerMoved: boolean } {
  const focused = document.activeElement;
  const down = new MouseEvent("mousedown", { bubbles: true, cancelable: true, button });
  const up = new MouseEvent("mouseup", { bubbles: true, cancelable: true, button });
  target.dispatchEvent(down);
  target.dispatchEvent(up);
  return {
    focusMoved: !down.defaultPrevented || document.activeElement !== focused,
    routerMoved: !up.defaultPrevented,
  };
}

const STAYS_PUT = { focusMoved: false, routerMoved: false };

describe("right panel thumb buttons", () => {
  it("go back and forward in the active browser tab instead of the app router", async () => {
    const actions: string[] = [];
    using _subscription = { [Symbol.dispose]: subscribePreviewAction((a) => actions.push(a)) };
    await using screen = await render(panel(BROWSER_SURFACE));
    const tabStrip = screen.container.querySelector("[data-right-panel-tabbar]")!;
    const content = screen.getByTestId("surface-content").element();

    expect(releaseThumbButton(tabStrip, 3)).toEqual(STAYS_PUT);
    expect(releaseThumbButton(content, 4)).toEqual(STAYS_PUT);
    // The address addon focuses its input on press; a thumb press must leave focus alone.
    expect(releaseThumbButton(screen.getByTestId("address-addon").element(), 3)).toEqual(STAYS_PUT);
    expect(actions).toEqual(["back", "forward", "back"]);

    // The page canvas already went back in the tab; the panel must not go back a second time.
    releaseThumbButton(screen.getByTestId("page-canvas").element(), 3);
    expect(actions).toEqual(["back", "forward", "back"]);
  });
});

async function pressModT() {
  const event = new KeyboardEvent("keydown", {
    key: "t",
    ctrlKey: true,
    bubbles: true,
    cancelable: true,
  });
  await act(() => {
    document.body.dispatchEvent(event);
  });
  return event.defaultPrevented;
}

describe("add surface launcher", () => {
  it("keeps menu focus and surface shortcuts working when Mod+T switches the Add menu to below", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    const onAddFiles = vi.fn();
    await using _screen = await render(
      <RightPanelTabs
        {...(panel(DIFF_SURFACE).props as RightPanelTabsProps)}
        open
        surfaces={[]}
        activeSurfaceId={null}
        keybindings={DEFAULT_RESOLVED_KEYBINDINGS}
        onAddFiles={onAddFiles}
      />,
    );

    expect(await pressModT()).toBe(true);
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    await vi.waitFor(() => {
      expect(menu.element().contains(document.activeElement)).toBe(true);
    });

    expect(await pressModT()).toBe(true);
    await expect.element(menu).toBeVisible();
    await expect.element(page.getByText("Add below")).toBeVisible();
    await vi.waitFor(() => {
      expect(menu.element().contains(document.activeElement)).toBe(true);
    });

    await userEvent.keyboard("f");
    await vi.waitFor(() => {
      expect(onAddFiles).toHaveBeenCalledTimes(1);
    });
    await expect.element(menu).not.toBeInTheDocument();
  });
});

describe("add menu from the keyboard", () => {
  const ref = scopeThreadRef(EnvironmentId.make("environment-local"), ThreadId.make("add-menu"));

  // Mounts the panel only while it is open, as the chat view does.
  function StorePanel() {
    const state = useRightPanelStore((store) =>
      selectThreadRightPanelState(store.byThreadKey, ref),
    );
    if (!state.isOpen) return null;
    return (
      <RightPanelTabs
        {...(panel(DIFF_SURFACE).props as RightPanelTabsProps)}
        open
        panelRef={ref}
        keybindings={DEFAULT_RESOLVED_KEYBINDINGS}
        surfaces={state.surfaces}
        activeSurfaceId={state.activeSurfaceId}
        onAddFiles={() => useRightPanelStore.getState().open(ref, "files")}
      />
    );
  }

  const paneSurfaceIds = () => {
    const state = selectThreadRightPanelState(useRightPanelStore.getState().byThreadKey, ref);
    return { active: state.activeSurfaceId, bottom: state.split?.bottomSurfaceIds ?? [] };
  };

  it("opens the closed panel with its menu, and a letter after a second Mod+T opens below", async () => {
    using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("Linux x86_64");
    useRightPanelStore.getState().open(ref, "diff");
    useRightPanelStore.getState().close(ref);
    await using _screen = await render(<StorePanel />);

    await act(() => openAddMenu(ref));
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    expect(page.getByText("Add below").query()).toBeNull();

    expect(await pressModT()).toBe(true);
    await expect.element(page.getByText("Add below")).toBeVisible();
    await vi.waitFor(() => {
      expect(menu.element().contains(document.activeElement)).toBe(true);
    });

    await userEvent.keyboard("f");
    await expect.element(menu).not.toBeInTheDocument();
    expect(paneSurfaceIds()).toEqual({ active: "files", bottom: ["files"] });
    expect(useRightPanelStore.getState().addMenu).toBeNull();
    useRightPanelStore.getState().removeThread(ref);
  });

  it("closes on Escape without adding a tab", async () => {
    useRightPanelStore.getState().open(ref, "diff");
    await using _screen = await render(<StorePanel />);

    await act(() => openAddMenu(ref, "below"));
    const menu = page.getByRole("menu");
    await expect.element(menu).toBeVisible();
    await vi.waitFor(() => {
      expect(menu.element().contains(document.activeElement)).toBe(true);
    });

    await userEvent.keyboard("{Escape}");
    await expect.element(menu).not.toBeInTheDocument();
    expect(useRightPanelStore.getState().addMenu).toBeNull();
    expect(paneSurfaceIds()).toEqual({ active: "diff", bottom: [] });
    useRightPanelStore.getState().removeThread(ref);
  });
});

describe("preview file tab context menu", () => {
  it("offers Keep open on preview file tabs and omits it on kept file tabs", async () => {
    showContextMenu.mockReset();
    const previewFile: RightPanelSurface = {
      id: "file:src/preview.ts",
      kind: "file",
      relativePath: "src/preview.ts",
      revealLine: null,
      revealRequestId: 1,
      tabMode: "preview",
    };
    const keptFile: RightPanelSurface = {
      id: "file:src/kept.ts",
      kind: "file",
      relativePath: "src/kept.ts",
      revealLine: null,
      revealRequestId: 2,
    };
    const onKeepFile = vi.fn();
    await using screen = await render(
      <RightPanelTabs
        {...(panel(previewFile).props as RightPanelTabsProps)}
        surfaces={[previewFile, keptFile]}
        activeSurfaceId={previewFile.id}
        onKeepFile={onKeepFile}
      />,
    );

    showContextMenu.mockResolvedValueOnce("keep-open");
    await act(async () => {
      screen
        .getByRole("button", { name: "preview.ts" })
        .element()
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => {
      expect(onKeepFile).toHaveBeenCalledWith("src/preview.ts");
    });
    const previewItems = showContextMenu.mock.calls[0]?.[0] as Array<{ id: string; label: string }>;
    expect(previewItems).toContainEqual({ id: "keep-open", label: "Keep open" });

    showContextMenu.mockResolvedValueOnce(null);
    await act(async () => {
      screen
        .getByRole("button", { name: "kept.ts" })
        .element()
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    await vi.waitFor(() => {
      expect(showContextMenu).toHaveBeenCalledTimes(2);
    });
    const keptItems = showContextMenu.mock.calls[1]?.[0] as Array<{ id: string; label: string }>;
    expect(keptItems.some((item) => item.id === "keep-open")).toBe(false);
  });
});

describe("side chat tab", () => {
  it("lays a right-to-left title out right to left in its tooltip", async () => {
    const sideChat: RightPanelSurface = {
      id: "thread:side-chat-1",
      kind: "thread",
      threadId: ThreadId.make("side-chat-1"),
    };
    await using screen = await render(panel(sideChat, [sideChat, DIFF_SURFACE]));
    await screen.getByText(SIDE_CHAT_TITLE, { exact: true }).hover();
    await vi.waitFor(() => {
      expect(page.getByText(SIDE_CHAT_TITLE, { exact: true }).all()).toHaveLength(2);
    });
    const tooltipTitle = page.getByText(SIDE_CHAT_TITLE, { exact: true }).last();
    await expect.element(tooltipTitle).toBeVisible();
    expect(tooltipTitle.element().closest("button")).toBeNull();
    expect(tooltipTitle.element().getAttribute("dir")).toBe("rtl");
  });
});

describe("split panel", () => {
  const ref = scopeThreadRef(EnvironmentId.make("environment-local"), ThreadId.make("split"));

  function MountProbe(props: { id: string; mounts: Map<string, number> }) {
    useState(() => props.mounts.set(props.id, (props.mounts.get(props.id) ?? 0) + 1));
    return <div data-testid={`content-${props.id}`} />;
  }

  function SplitPanel(props: { mounts: Map<string, number> }) {
    const state = useRightPanelStore((store) =>
      selectThreadRightPanelState(store.byThreadKey, ref),
    );
    return (
      <RightPanelTabs
        {...(panel(DIFF_SURFACE).props as RightPanelTabsProps)}
        panelRef={ref}
        surfaces={state.surfaces}
        activeSurfaceId={state.activeSurfaceId}
        onActivate={(surface) => useRightPanelStore.getState().activateSurface(ref, surface.id)}
        renderSurface={(surface) => <MountProbe id={surface.id} mounts={props.mounts} />}
      />
    );
  }

  it("stacks two panes with their own tabs and keeps a moved tab mounted", async () => {
    showContextMenu.mockReset();
    const store = useRightPanelStore.getState();
    store.open(ref, "diff");
    store.open(ref, "files");
    store.moveSurfaceToPane(ref, "files", "bottom");
    const mounts = new Map<string, number>();
    await using screen = await render(<SplitPanel mounts={mounts} />);

    const panes = () =>
      Array.from(screen.container.querySelectorAll<HTMLElement>("[data-right-panel-pane]")).map(
        (pane) => [
          pane.dataset.rightPanelPane,
          pane.firstElementChild?.getAttribute("data-testid"),
        ],
      );
    expect(panes()).toEqual([
      ["top", "content-diff"],
      ["bottom", "content-files"],
    ]);
    expect(screen.container.querySelectorAll("[data-right-panel-tabbar]")).toHaveLength(2);
    expect(screen.container.querySelector('[role="separator"]')).not.toBeNull();

    showContextMenu.mockResolvedValueOnce("move-to-pane");
    await act(async () => {
      screen
        .getByRole("button", { name: "Files" })
        .element()
        .dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    });
    expect(showContextMenu.mock.calls[0]?.[0]).toContainEqual({
      id: "move-to-pane",
      label: "Move to top",
    });
    await vi.waitFor(() => {
      expect(panes()).toEqual([["top", "content-files"]]);
    });
    expect(screen.container.querySelectorAll("[data-right-panel-tabbar]")).toHaveLength(1);
    expect(mounts.get("files")).toBe(1);

    await act(() => useRightPanelStore.getState().moveSurfaceToPane(ref, "files", "bottom"));
    expect(panes()).toEqual([
      ["top", "content-diff"],
      ["bottom", "content-files"],
    ]);
    expect(mounts.get("files")).toBe(1);
    useRightPanelStore.getState().removeThread(ref);
  });
});
