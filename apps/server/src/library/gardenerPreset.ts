import {
  LIBRARY_GARDENER_TITLE,
  type ProjectId,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ItemTaskLauncher from "../items/ItemTaskLauncher.ts";
import * as ScheduledTaskService from "../scheduledTasks/ScheduledTaskService.ts";

export const GARDENER_PROMPT = [
  "Tend the user's library so it holds only what is still relevant and true.",
  "1. Call library_stats and library_health. Note the size.",
  "2. Merge each group in `duplicates` whose entries say the same thing with library_merge. Merges can be undone, so do them yourself. Skip references; they cannot be merged.",
  "3. Check stale, unused and low-confidence entries against newer memories and their sources with library_search and reference_read. Look for memories that contradict each other; the older one is usually wrong.",
  "4. Never delete anything yourself. Put every entry that should go into one item_create call with kind `decision` and `prune`: each id, its title, and a short reason. Skip this when nothing should go.",
  "5. Call library_stats again, then item_complete with a short report: what you kept, merged and proposed to remove, and the size before and after.",
].join("\n");

// Mondays at 09:00 in the server's zone.
const WEEKLY = { type: "fixed_time", timeOfDay: "09:00", weekdays: [1] } as const;

/** Offered from the Library page; returns the existing gardener instead of adding another. */
export const setUpGardener = Effect.fn("LibraryGardener.setUp")(function* (
  services: {
    readonly tasks: ScheduledTaskService.ScheduledTaskService["Service"];
    readonly launcher: ItemTaskLauncher.ItemTaskLauncher["Service"];
  },
  projectId: ProjectId,
) {
  const existing = (yield* services.tasks.list()).tasks.find(
    (task) => task.title === LIBRARY_GARDENER_TITLE,
  );
  if (existing !== undefined) return { taskId: existing.id, created: false };
  const defaults = yield* services.launcher.defaults(projectId);
  const input: ScheduledTaskUpsertInput = {
    title: LIBRARY_GARDENER_TITLE,
    prompt: GARDENER_PROMPT,
    enabled: true,
    schedule: WEEKLY,
    projectId,
    threadMode: "new_thread",
    workspaceStrategy: { type: "root" },
    modelSelection: defaults.modelSelection,
    runtimeMode: defaults.runtimeMode,
    interactionMode: "default",
    createdBy: "user",
    creationSource: "server",
  };
  const { task } = yield* services.tasks.upsert(input);
  return { taskId: task.id, created: true };
});
