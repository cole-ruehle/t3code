# 04 · autonomous-tasks

Created: 2026-12-13
Modified: 2026-12-13

The composer's **Thread / Autonomous** toggle. Autonomous creates a `task` Item whose thread runs in the background. The run's outcome and approval requests drive the Item: approvals and questions become `decision` Items.

## Design decisions

- **The toggle defaults to Thread,** so today's behavior is unchanged. It lives in `ComposerFooterModeControls`.
- **Autonomous launch:**
  - Uses the existing `ThreadLaunchService.launch`.
  - The project is the one selected in the composer. There's no triage-picked project yet; triage arrives with Slack (slice 09).
  - Code-changing tasks get their own worktree.
  - The thread is linked as the primary thread in `item_threads`.
- **`ItemThreadReactor`** consumes `streamDomainEvents` (pattern: `DelegatedTaskQuestionReactor`) and only touches threads linked to an Item:

  | Event                                                      | Item change                                               |
  | ---------------------------------------------------------- | --------------------------------------------------------- |
  | `runtime-request.updated` (pending)                        | Linked `decision` Item; parent → `needs_you`              |
  | `runtime-request.updated` (resolved / expired / cancelled) | Decision → `done`; parent back to `working`               |
  | `run.updated` completed + `item_complete` called           | `done`, with that outcome                                 |
  | `run.updated` completed, no `item_complete`                | `needs_you` (outcome missing). Never silently "succeeded" |
  | `run.updated` failed / interrupted                         | `needs_you`, with a `failed` flag                         |

- **Decision actions** call the existing `RuntimeRequestServiceV2.respond`, so it's the same path as answering in the thread. Approve once, Deny, and Answer (for `user_input`). "Always allow" arrives in slice 06.

## Technical requirements

- `items.create { kind: "task", prompt, projectRef, model }`. The server launches the thread and links it.
- `items.act` gains `approve` and `deny` (with `requestId`) and `answer`.
- The decision panel body shows the tool, the command or path, and the asking thread.
- Every provider: the decisions come from the shared `OrchestrationV2RuntimeRequest`, so Claude, Codex and ACP all work without adapter changes in this slice.

## Files

| Change | Path                                                                                                                                              |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| modify | `apps/web/src/components/chat/ComposerFooterControls.tsx` (toggle), `apps/web/src/components/chat/useComposerSend.ts` (Autonomous → `createItem`) |
| add    | `apps/server/src/items/ItemThreadReactor.ts`, `ItemThreadReactor.test.ts`                                                                         |
| add    | `apps/server/src/items/ItemTaskLauncher.ts` (wraps `ThreadLaunchService.launch` + link)                                                           |
| modify | `apps/server/src/server.ts` (reactor worker layer, `Layer.effectDiscard(start())`)                                                                |
| modify | `packages/contracts/src/items.ts` (task create payload; approve/deny/answer)                                                                      |
| add    | `apps/web/src/components/item/ItemDecisionBody.tsx`                                                                                               |
| modify | `apps/web/src/i18n/translations/*.json`                                                                                                           |

```mermaid
sequenceDiagram
  participant Me
  participant C as Composer (Autonomous)
  participant IS as ItemService
  participant TL as ThreadLaunchService
  participant O as Orchestrator
  participant R as ItemThreadReactor
  Me->>C: prompt + send
  C->>IS: items.create(task)
  IS->>TL: launch(worktree)
  TL->>O: thread + run
  O-->>R: runtime-request.updated (pending)
  R->>IS: decision Item, parent needs_you
  Me->>IS: approve
  IS->>O: RuntimeRequestServiceV2.respond
  O-->>R: run.updated completed
  R->>IS: done with outcome / needs_you if none
```

## Acceptance criteria

- [ ] Thread mode is exactly as upstream
- [ ] Autonomous creates a `task` Item and a thread in its own worktree, and the thread shows the Item banner
- [ ] A Claude approval prompt and a Codex command approval each appear as `decision` Items; approving from the panel unblocks the run
- [ ] A run that finishes without `item_complete` lands in Needs you as "no outcome", not as done
- [ ] A failed run shows as failed, with Retry relaunching it in the same thread
- [ ] Test with the Replay (dev) provider, then once with Haiku
