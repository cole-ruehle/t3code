import { useAtomValue } from "@effect/atom-react";
import { acceptedMeeting, partitionHomeItems } from "@t3tools/client-runtime/state/home-ordering";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import { snoozeWakeLabel } from "@t3tools/client-runtime/state/thread-settled";
import { T, useGT, useMessages } from "gt-react";
import { ArrowUpIcon } from "lucide-react";
import { useState, type FormEvent } from "react";

import { openCommandPalette } from "~/commandPaletteBus";
import { isElectron } from "~/env";
import { shortcutLabelForCommand } from "~/keybindings";
import { primaryServerKeybindingsAtom } from "~/state/server";
import {
  readLastUsedProjectKey,
  resolveDefaultProjectRef,
  useNewThreadHandler,
} from "~/hooks/useHandleNewThread";
import { useNowMinute } from "~/hooks/useNowMinute";
import { getClientSettings, useClientSettings } from "~/hooks/useSettings";
import { workspaceAreaProps } from "~/lib/workspaceFocus";
import { readProjects } from "~/state/entities";
import { usePrimaryPresence } from "~/state/presence";
import { useAtomCommand } from "~/state/use-atom-command";
import { type EnvironmentItem, useEnvironmentItems, workItemEnvironment } from "~/state/workItems";
import { formatRelativeTimeLabel, formatUpcomingTimestamp } from "~/timestampFormat";
import { useUiStateStore } from "~/uiStateStore";
import { composerAutonomousAtom, deriveAutonomousTaskTitle } from "../chat/composerAutonomous";
import { ComposerAutonomousToggle } from "../chat/ComposerFooterControls";
import { PanelLayoutControls } from "../chat/PanelLayoutControls";
import { Button } from "../ui/button";
import { SidebarInset } from "../ui/sidebar";
import { Textarea } from "../ui/textarea";
import { WorkspaceBreadcrumb, WorkspaceBreadcrumbItem } from "../WorkspaceBreadcrumb";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import { WorkspacePageHeader } from "../WorkspacePageHeader";
import { HomeItemPanel, toggleHomePanel, useHomePanelState } from "./HomeItemPanel";
import { HomeNeedsYou } from "./HomeNeedsYou";
import { UndoSendButton } from "../item/UndoSendButton";
import { useOpenItem } from "../item/useOpenItem";
import { HomeItemLine, HomeSection, HomeSectionEmpty } from "./HomeSection";

const noop = () => undefined;

export function HomePage() {
  const gt = useGT();
  const resolve = useMessages();
  const nowIso = useNowMinute();
  const now = Date.parse(nowIso);
  const items = useEnvironmentItems();
  const openItem = useOpenItem();
  const panel = useHomePanelState();
  const keybindings = useAtomValue(primaryServerKeybindingsAtom);
  const presence = usePrimaryPresence()?.state;
  const leftAt = presence?.away ? presence.since : presence?.leftAt;
  const { needsYou, handled, inMotion, comingUp } = partitionHomeItems(
    items,
    now,
    leftAt ? Date.parse(leftAt) : undefined,
  );
  const timeLabel = (iso: string) => (
    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
      {formatRelativeTimeLabel(iso, now, resolve)}
    </span>
  );

  return (
    <SidebarInset
      {...workspaceAreaProps("home", 1, gt({ context: "the home screen" })`Home`)}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <div className="relative flex min-h-0 flex-1">
        <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-background">
          <WorkspacePageHeader
            electron={isElectron}
            reserveNativeControls={!panel.isOpen}
            className="bg-background"
          >
            <WorkspaceBreadcrumb ariaLabel={gt`Home breadcrumb`}>
              <WorkspaceBreadcrumbItem current>
                <h1 className="truncate">
                  <T context="the home screen">Home</T>
                </h1>
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            <div className="min-w-0 flex-1" />
            <div
              className="flex items-center gap-1 [-webkit-app-region:no-drag]"
              data-workspace-titlebar-controls
            >
              <PanelLayoutControls
                showTerminalControl={false}
                showThreadPanelControl={false}
                terminalAvailable={false}
                terminalOpen={false}
                terminalShortcutLabel={null}
                threadPanelOpen={false}
                threadPanelPresentation="inline"
                threadPanelShortcutLabel={null}
                onToggleThreadPanel={noop}
                rightPanelAvailable={panel.surfaces.length > 0}
                rightPanelOpen={panel.isOpen}
                rightPanelShortcutLabel={shortcutLabelForCommand(keybindings, "rightPanel.toggle")}
                rightPanelUnavailableLabel={gt`Open an Item first`}
                onToggleTerminal={noop}
                onToggleRightPanel={toggleHomePanel}
              />
            </div>
          </WorkspacePageHeader>
          <div className="topbar-scroll-fade scrollbar-gutter-both min-h-0 flex-1 overflow-y-auto">
            <WorkspacePageContainer className="gap-5">
              <HomeComposer />
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                <h2 className="text-lg font-semibold">
                  <T>Since you left</T>
                </h2>
                <span className="text-sm text-muted-foreground">
                  {gt`${{ needs: needsYou.length }} need you · ${{ handled: handled.length }} handled · ${{ running: inMotion.length }} in motion`}
                </span>
              </div>
              <HomeNeedsYou items={needsYou} now={now} onOpen={openItem} />
              <div className="grid gap-5 sm:grid-cols-2">
                <HomeSection title={gt`Handled`}>
                  {handled.length === 0 ? (
                    <HomeSectionEmpty>
                      <T>Nothing handled since you left.</T>
                    </HomeSectionEmpty>
                  ) : (
                    handled.map((item) => (
                      <div
                        key={`${item.environmentId}:${item.id}`}
                        className="flex items-center gap-2 not-first:border-t"
                      >
                        <HomeItemLine
                          item={item}
                          onOpen={openItem}
                          trailing={timeLabel(item.updatedAt)}
                        />
                        <span className="shrink-0 pe-2 empty:hidden">
                          <UndoSendButton environmentId={item.environmentId} item={item} />
                        </span>
                      </div>
                    ))
                  )}
                </HomeSection>
                <div className="flex min-w-0 flex-col gap-5">
                  <HomeSection title={gt`In motion`}>
                    {inMotion.length === 0 ? (
                      <HomeSectionEmpty>
                        <T>No agents are working on Items.</T>
                      </HomeSectionEmpty>
                    ) : (
                      inMotion.map((item) => (
                        <HomeItemLine
                          key={`${item.environmentId}:${item.id}`}
                          item={item}
                          onOpen={openItem}
                          trailing={
                            <span className="flex shrink-0 items-center gap-1.5 text-xs text-muted-foreground">
                              <span aria-hidden className="size-1.5 rounded-full bg-info" />
                              {item.status === "triaging" ? gt`Triaging` : gt`Working`}
                            </span>
                          }
                        />
                      ))
                    )}
                  </HomeSection>
                  <HomeSection title={gt`Coming up`}>
                    {comingUp.length === 0 ? (
                      <HomeSectionEmpty>
                        <T>Nothing scheduled.</T>
                      </HomeSectionEmpty>
                    ) : (
                      comingUp.map((item) => (
                        <HomeItemLine
                          key={`${item.environmentId}:${item.id}`}
                          item={item}
                          onOpen={openItem}
                          trailing={<ComingUpWhen item={item} nowIso={nowIso} />}
                        />
                      ))
                    )}
                  </HomeSection>
                </div>
              </div>
            </WorkspacePageContainer>
          </div>
        </div>
        <HomeItemPanel />
      </div>
    </SidebarInset>
  );
}

/** When a Coming up entry happens: an accepted meeting's start, or a snoozed Item's wake. */
function ComingUpWhen(props: { item: EnvironmentItem; nowIso: string }) {
  const resolve = useMessages();
  const timestampFormat = useClientSettings((settings) => settings.timestampFormat);
  const meeting = acceptedMeeting(props.item);
  const label = meeting
    ? formatUpcomingTimestamp(
        meeting.start,
        timestampFormat,
        Date.parse(props.nowIso),
        undefined,
        resolve,
      )
    : props.item.snoozedUntil
      ? snoozeWakeLabel(props.item.snoozedUntil, { now: props.nowIso }, resolve)
      : null;
  return label === null ? null : (
    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{label}</span>
  );
}

/**
 * Starts a draft in the project a new thread would use, carrying the text, so the full composer
 * picks the model and sends. Autonomous sends a task there instead, on the project's default model.
 */
function HomeComposer() {
  const gt = useGT();
  const handleNewThread = useNewThreadHandler();
  const autonomous = useAtomValue(composerAutonomousAtom);
  const createItem = useAtomCommand(workItemEnvironment.createItem);
  const openItem = useOpenItem();
  const [prompt, setPrompt] = useState("");

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const text = prompt.trim();
    if (text.length === 0) return;
    const projectRef = resolveDefaultProjectRef(
      readProjects(),
      useUiStateStore.getState().projectOrder,
      readLastUsedProjectKey(),
      true,
      selectProjectGroupingSettings(getClientSettings()),
    );
    if (projectRef === null) {
      openCommandPalette({ open: "new-thread-in" });
      return;
    }
    if (!autonomous) {
      void handleNewThread(projectRef, { prompt: text });
      return;
    }
    const { environmentId, projectId } = projectRef;
    void createItem({
      environmentId,
      input: {
        kind: "task",
        source: "me",
        title: deriveAutonomousTaskTitle(text),
        prompt: text,
        projectId,
      },
    }).then((created) => {
      if (created._tag !== "Success") return;
      setPrompt("");
      openItem({ environmentId, id: created.value.id, title: created.value.title });
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col items-end gap-2">
      <Textarea
        value={prompt}
        onChange={(event) => setPrompt(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
            submit(event);
          }
        }}
        rows={2}
        placeholder={gt`What should get done?`}
        aria-label={gt`Start a thread`}
      />
      <div className="flex items-center gap-1">
        <ComposerAutonomousToggle size="sm" />
        <Button
          type="submit"
          size="icon-sm"
          disabled={prompt.trim().length === 0}
          aria-label={autonomous ? gt`Start task` : gt`Start thread`}
        >
          <ArrowUpIcon />
        </Button>
      </div>
    </form>
  );
}
