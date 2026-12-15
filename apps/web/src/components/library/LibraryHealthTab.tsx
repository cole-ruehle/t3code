import { useAtomValue } from "@effect/atom-react";
import { selectProjectGroupingSettings } from "@t3tools/client-runtime/state/project-grouping";
import {
  type EnvironmentId,
  LIBRARY_GARDENER_TITLE,
  type LibraryHealth,
  LibraryMemoryId,
  type LibraryRecord,
} from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { T, useGT, useMessages } from "gt-react";
import type { ReactNode } from "react";

import { useNowMinute } from "~/hooks/useNowMinute";
import { getClientSettings } from "~/hooks/useSettings";
import { readLastUsedProjectKey, resolveDefaultProjectRef } from "~/hooks/useHandleNewThread";
import { readProjects } from "~/state/entities";
import { libraryEnvironment } from "~/state/library";
import { serverEnvironment } from "~/state/server";
import { useAtomCommand } from "~/state/use-atom-command";
import { formatRelativeTimeLabel } from "~/timestampFormat";
import { useUiStateStore } from "~/uiStateStore";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { LibraryRecordRow } from "./LibraryRecordRow";

const NO_INPUT = {};

function Section(props: { title: string; count: number; hint?: ReactNode; children: ReactNode }) {
  if (props.count === 0) return null;
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-sm font-medium">
        {props.title} <span className="text-muted-foreground tabular-nums">{props.count}</span>
      </h3>
      {props.hint ? <p className="text-xs text-muted-foreground">{props.hint}</p> : null}
      <ul className="flex flex-col gap-2">{props.children}</ul>
    </section>
  );
}

/** The weekly gardener, offered here and never set up without asking. */
function GardenerCard(props: { environmentId: EnvironmentId; canEdit: boolean }) {
  const { environmentId } = props;
  const gt = useGT();
  const resolve = useMessages();
  const now = useNowMinute();
  const setUp = useAtomCommand(libraryEnvironment.setUpGardener);
  const tasks = AsyncResult.getOrElse(
    useAtomValue(serverEnvironment.scheduledTasksLive({ environmentId, input: NO_INPUT })),
    () => null,
  );
  const gardener = tasks?.tasks.find((task) => task.title === LIBRARY_GARDENER_TITLE);

  const offer = () => {
    const projectRef = resolveDefaultProjectRef(
      readProjects().filter((project) => project.environmentId === environmentId),
      useUiStateStore.getState().projectOrder,
      readLastUsedProjectKey(),
      true,
      selectProjectGroupingSettings(getClientSettings()),
    );
    if (projectRef === null) {
      toastManager.add({
        type: "error",
        title: gt`Add a project first; the gardener runs in one.`,
      });
      return;
    }
    void setUp({ environmentId, input: { projectId: projectRef.projectId } });
  };

  return (
    <section className="flex flex-col gap-2 rounded-lg border bg-card/40 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">
          <T context="the scheduled task that tends the library">Gardener</T>
        </span>
        <span className="flex-1" />
        {gardener === undefined ? (
          <Button size="sm" disabled={!props.canEdit || tasks === null} onClick={offer}>
            <T>Set up weekly gardener</T>
          </Button>
        ) : (
          <Button size="sm" variant="outline" render={<Link to="/settings/scheduled-tasks" />}>
            <T context="verb, open the gardener's scheduled task settings">Manage</T>
          </Button>
        )}
      </div>
      <p className="text-muted-foreground">
        {gardener === undefined ? (
          <T>
            Once a week an agent merges duplicates on its own, then asks you on Home before removing
            anything stale, unused or contradicted.
          </T>
        ) : gardener.lastRunAt === null ? (
          gt`Set up. It runs every Monday at 09:00.`
        ) : (
          gt`Last ran ${{ when: formatRelativeTimeLabel(gardener.lastRunAt, Date.parse(now), resolve) }}. It runs every Monday at 09:00.`
        )}
      </p>
    </section>
  );
}

/** What the gardener would look at: unused, stale, doubtful and duplicate entries. */
export function LibraryHealthTab(props: {
  environmentId: EnvironmentId;
  health: LibraryHealth | null;
  collections: ReadonlyArray<string>;
  canEdit: boolean;
}) {
  const { environmentId, health } = props;
  const gt = useGT();
  const resolve = useMessages();
  const now = useNowMinute();
  const act = useAtomCommand(libraryEnvironment.act);
  const row = (record: LibraryRecord, stale = false) => (
    <LibraryRecordRow
      key={record.id}
      environmentId={environmentId}
      record={stale ? { ...record, stale } : record}
      collections={props.collections}
      canEdit={props.canEdit}
    />
  );

  return (
    <div className="flex flex-col gap-5">
      <GardenerCard environmentId={environmentId} canEdit={props.canEdit} />
      {health === null ? null : (
        <>
          <Section title={gt`Recent merges`} count={health.merges.length}>
            {health.merges.map((merge) => (
              <li
                key={merge.id}
                className="flex items-center gap-2 rounded-lg border bg-card/40 px-3 py-2 text-sm"
              >
                <span className="min-w-0 flex-1 truncate">
                  {gt`Merged ${{ count: merge.mergedIds.length + 1 }} memories into "${{ title: merge.title }}" ${{ when: formatRelativeTimeLabel(merge.createdAt, Date.parse(now), resolve) }}`}
                </span>
                <Button
                  size="xs"
                  variant="outline"
                  disabled={!props.canEdit}
                  onClick={() =>
                    void act({
                      environmentId,
                      input: { action: { type: "undoMerge", id: merge.id } },
                    })
                  }
                >
                  <T context="verb, restore the memories a merge removed">Undo</T>
                </Button>
              </li>
            ))}
          </Section>
          <Section title={gt`Near-duplicates`} count={health.duplicates.length}>
            {health.duplicates.map((group) => {
              const memories = group.records.filter((record) => record.type === "memory");
              return (
                <li
                  key={group.records.map((record) => record.id).join()}
                  className="flex flex-col gap-2 rounded-lg border border-dashed p-2"
                >
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span className="flex-1">
                      {gt`${{ percent: Math.round(group.similarity * 100) }}% alike`}
                    </span>
                    {memories.length >= 2 ? (
                      <Button
                        size="xs"
                        disabled={!props.canEdit}
                        onClick={() =>
                          void act({
                            environmentId,
                            input: {
                              action: {
                                type: "merge",
                                ids: memories.map((record) => LibraryMemoryId.make(record.id)),
                              },
                            },
                          })
                        }
                      >
                        <T context="verb, combine duplicate memories into one">Merge</T>
                      </Button>
                    ) : null}
                  </div>
                  <ul className="flex flex-col gap-2">
                    {group.records.map((record) => row(record))}
                  </ul>
                </li>
              );
            })}
          </Section>
          <Section
            title={gt`Stale sources`}
            count={health.stale.length}
            hint={<T>Files that changed since they were saved, and threads with new replies.</T>}
          >
            {health.stale.map((record) => row(record, true))}
          </Section>
          <Section title={gt`Low confidence`} count={health.lowConfidence.length}>
            {health.lowConfidence.map((record) => row(record))}
          </Section>
          <Section title={gt`Not used in 90 days`} count={health.unused.length}>
            {health.unused.map((record) => row(record))}
          </Section>
          <Section title={gt`Never used`} count={health.neverUsed.length}>
            {health.neverUsed.map((record) => row(record))}
          </Section>
          <p className="text-xs text-muted-foreground">
            <T>
              Contradictions take a model to judge, so they aren't listed here. The gardener checks
              for them when it runs.
            </T>
          </p>
        </>
      )}
    </div>
  );
}

/** How many entries Health lists, for the tab's count. */
export const healthCount = (health: LibraryHealth | null) =>
  health === null
    ? 0
    : health.duplicates.length +
      health.stale.length +
      health.lowConfidence.length +
      health.unused.length;
