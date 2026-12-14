# 01 · items-core

Created: 2026-12-13
Modified: 2026-12-13

The Item model on the server: storage, lifecycle, an incremental subscription, RPC commands and the MCP tools. No UI yet.

## Design decisions

- **Items are not orchestration events.** They are a plain table in `handled.sqlite`, with a `PubSub` change stream like `ScheduledTaskService.subscribeList`. Orchestration stays upstream's, and Items reference thread ids.
- **One transition function** owns the lifecycle in spec §3. Every producer (composer, reactors, Slack, email, MCP) calls `ItemService.create` / `ItemService.transition`, and an invalid transition fails with a typed error.
- **List payloads are summaries:** `ItemSummary` carries no draft body and no context. `items.get` returns the full Item. Wire budget: [16_performance-regressions.md](../../docs/internals/16_performance-regressions.md).
- **Naming:** client-runtime already has `itemSupport.ts` (turn items), so the client state file is `workItems.ts`.

## Technical requirements

- Contracts:
  - `Item`, `ItemSummary`, `ItemKind`, `ItemStatus`, `ItemSource`, `ItemExternalRef` and `ItemDraft` schemas.
  - RPCs `items.subscribe` (stream: snapshot, then deltas), `items.get`, `items.create` and `items.act`.
- `items.act` actions in this slice: `snooze`, `unsnooze`, `dismiss`, `restore`, `reopen`, `complete`. Later slices add theirs.
- Scopes: subscribe/get are read; create/act are `AuthOrchestrationOperateScope` in `CLIENT_GUARDED_RPC_SCOPES`.
- Tables: `items`, `item_threads` (item id, thread id, primary flag), `item_events` (timeline). Index on `(status, updatedAt)`.
- Snooze wake-up uses the existing `Scheduler`.
- MCP toolkit `items`: `item_create`, `item_get`, `item_list`, `item_complete`, `item_escalate` (creates a `decision` Item linked to the calling thread).
- Client runtime: `workItemsLive` subscription atom family and `actOnItem` / `createItem` commands, with `permissionAtom` gating.

## Files

| Change | Path                                                                                                      |
| ------ | --------------------------------------------------------------------------------------------------------- |
| add    | `packages/contracts/src/items.ts`                                                                         |
| modify | `packages/contracts/src/rpc.ts` (`WS_METHODS` + `Rpc.make` + add to `WsRpcGroup`)                         |
| modify | `packages/contracts/src/clientRpcPermissions.ts`                                                          |
| modify | `packages/contracts/src/index.ts` (export)                                                                |
| add    | `apps/server/src/handled/migrations/002_Items.ts`                                                         |
| add    | `apps/server/src/items/ItemService.ts`, `itemLifecycle.ts` (pure transition table), `ItemService.test.ts` |
| add    | `apps/server/src/mcp/toolkits/items/{tools.ts,handlers.ts}`                                               |
| modify | `apps/server/src/mcp/McpHttpServer.ts` (`layerItemsToolkit` next to `layerIssuesToolkit`)                 |
| modify | `apps/server/src/ws.ts` (handlers)                                                                        |
| modify | `apps/server/src/server.ts` (provide `ItemService.layer`)                                                 |
| add    | `packages/client-runtime/src/state/workItems.ts`                                                          |
| modify | `evals/` (an `item_escalate` description case, per [evals/README.md](../../evals/README.md))              |

```mermaid
sequenceDiagram
  participant P as Producer (RPC / MCP / reactor)
  participant IS as ItemService
  participant L as itemLifecycle
  participant DB as handled.sqlite
  participant PS as PubSub
  participant C as Client (workItemsLive)
  P->>IS: create / transition(id, action)
  IS->>L: next(status, action)
  L-->>IS: new status | InvalidTransition
  IS->>DB: write item + item_events
  IS->>PS: publish delta
  PS-->>C: ItemSummary delta
```

## Acceptance criteria

- [ ] `itemLifecycle` tests cover every arrow in spec §3 and reject the invalid ones
- [ ] `items.subscribe` sends a snapshot and then only deltas; a summary never includes the draft text
- [ ] An agent in a Claude thread and one in a Codex thread can each `item_create` and `item_escalate`; the Item links back to their thread
- [ ] A snooze wakes at its time and survives a server restart
- [ ] Every action has its reverse (snooze/unsnooze, dismiss/restore, complete/reopen)
