# 07 · unattended-runs

Created: 2026-12-13
Modified: 2026-12-13

Unattended runs get a preamble, retries, and real outcomes, and scheduled tasks become Items. This also fixes the scheduled-task bugs found in the audit.

## Design decisions

- **Preamble** for runs started while Away or from an autonomous task:
  - the run is unattended;
  - the actions it can't use (the Ask-every-time list from slice 06);
  - use `item_escalate` instead of asking;
  - finish with `item_complete`.

  It's injected as the first prompt block, like `webhookTemplate.ts` does. It's model-facing text, so it gets an eval.

- **Retries:** transient provider errors retry with backoff, 3 times. Usage limits resume at reset by turning on the existing usage-limit resume for Item threads.
- **Scheduled tasks produce Items.** Each run creates or updates a `task` Item, so it shows on Home with a real outcome.
- **Audit fixes, which upstream may take too, as a separate small branch:**
  - `ScheduledTaskService.ts:1395` sets `lastRunStatus = "succeeded"` when the dispatch succeeds. It should be `"running"`, with `recordRunOutcome` setting the final status.
  - `ScheduledTaskService.ts:1054` returns silently after waiting 24h. It should record `"timed_out"`.
  - Overlap guard: a `new_thread` task skips the run (and logs it) while its previous run is still active.

## Technical requirements

- `UnattendedPolicy.preamble(mode, deniedList)` is a pure function with an eval case in `evals/`.
- Retry wrapper in `ItemTaskLauncher` using `Schedule.exponential` limited to 3.
- `ScheduledTaskService` calls `ItemService.create` / `transition` at the run seams. This is a producer call only; the scheduling logic isn't otherwise touched.
- Existing `ScheduledTaskService.test.ts` cases are updated for the status changes.

## Files

| Change | Path                                                                                                                       |
| ------ | -------------------------------------------------------------------------------------------------------------------------- |
| add    | `apps/server/src/items/UnattendedPolicy.ts` + test                                                                         |
| modify | `apps/server/src/items/ItemTaskLauncher.ts` (preamble + retry)                                                             |
| modify | `apps/server/src/scheduledTasks/ScheduledTaskService.ts` (L1395 status, L1054 timeout, overlap guard, Item producer calls) |
| modify | `apps/server/src/scheduledTasks/ScheduledTaskService.test.ts`                                                              |
| modify | `packages/contracts/src/scheduledTask.ts` (`running`, `timed_out`, `skipped_overlap` statuses)                             |
| add    | `evals/` case: the unattended agent escalates instead of asking, and calls `item_complete`                                 |

```mermaid
sequenceDiagram
  participant Sch as Scheduler
  participant ST as ScheduledTaskService
  participant IS as ItemService
  participant L as ItemTaskLauncher
  participant O as Orchestrator
  Sch->>ST: due
  ST->>ST: previous run active? → skip + log
  ST->>IS: create task Item (running)
  ST->>L: launch with preamble
  L->>O: run (retry ×3 on transient)
  O-->>ST: terminal run → recordRunOutcome
  ST->>IS: done / needs_you / timed_out
```

## Acceptance criteria

- [ ] A scheduled task shows `running` until its run ends, and then the real result
- [ ] A run that never ends shows `timed_out` after the wait, not silence
- [ ] A second firing while the first is still running is skipped, and the skip is visible
- [ ] A transient provider error retries and succeeds without my involvement
- [ ] The eval shows agents calling `item_escalate` and `item_complete` under the preamble (Claude + Codex)
