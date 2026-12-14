# 05 · presence-away

Created: 2026-12-13
Modified: 2026-12-13

Computed Away/Here: screen lock counts as Away, there's a footer pill to override it, keep-awake holds while Away, and push notifications fire for Needs you while Away.

## Design decisions

- **Lock already reaches the server.** `DesktopTelemetryPublisher` sends `lock-screen`/`unlock-screen` to `HostPowerMonitor` (`locked` in `HostPowerSnapshot`). `PresenceService` subscribes to `HostPowerMonitor.streamChanges`, so no new IPC is needed.
- **Away is true when:**
  - the host is locked or suspended; or
  - no client has interacted for N minutes (default 10); or
  - I set the pill to Away.

  Setting the pill to Here holds until the next lock.

- **Interaction** comes from `presence.ping`, sent by clients throttled to one per minute on input. `ThreadViewers.ts` is the nearest existing pattern.
- **KeepAwake:**
  - `hasActiveWork` gains an "Away and anything to do" input: a source is connected, or an Item is `working`.
  - It respects a battery floor (default 20%) from `HostPowerSnapshot`.
  - A closed lid still sleeps. That's documented, not fixed.
- **Push:** a Needs you transition while Away goes out through `AgentAwarenessRelay`'s existing delivery.
- **Coming back:** the Away → Here transition opens Home, once, on the client that caused it.

## Technical requirements

- Contracts: `PresenceState { away, reason: locked|idle|manual|suspended, since }`, the RPCs `presence.subscribe`, `presence.ping` and `presence.set`, and server settings `awayIdleMinutes` and `keepAwakeBatteryFloor`.
- Server: `PresenceService` (`Effect.fn`) that combines the host power stream, pings and the manual override.
- The `KeepAwake` change is small: one more `active` input and a battery check.
- `AgentAwarenessRelay`: a new notification kind "item needs you", sent only while Away.
- Web: the Away/Here pill in `SidebarChrome` next to the update pills, plus a ping on input.

## Files

| Change | Path                                                                                                                     |
| ------ | ------------------------------------------------------------------------------------------------------------------------ |
| add    | `packages/contracts/src/presence.ts`; modify `rpc.ts`, `clientRpcPermissions.ts`, `settings.ts`                          |
| add    | `apps/server/src/presence/PresenceService.ts`, `PresenceService.test.ts`                                                 |
| modify | `apps/server/src/background/KeepAwake.ts` (`hasActiveWork` + battery floor)                                              |
| modify | `apps/server/src/relay/AgentAwarenessRelay.ts` (Item notifications)                                                      |
| modify | `apps/server/src/server.ts`, `apps/server/src/ws.ts`                                                                     |
| add    | `packages/client-runtime/src/state/presence.ts`                                                                          |
| modify | `apps/web/src/components/sidebar/SidebarChrome.tsx` (pill), `apps/web/src/components/home/HomePage.tsx` (Since you left) |
| modify | `apps/web/src/i18n/translations/*.json`                                                                                  |

```mermaid
flowchart LR
  D[Desktop powerMonitor<br/>lock / unlock] --> HPM[HostPowerMonitor · existing]
  CL[Clients] -->|presence.ping / set| PS[PresenceService]
  HPM --> PS
  PS -->|away| KA[KeepAwake<br/>hold while away + work]
  PS -->|away| REL[AgentAwarenessRelay<br/>push]
  PS -->|state| W[Pill · Home]
  IS[ItemService] -->|needs_you| REL
```

## Acceptance criteria

- [ ] Locking the Mac turns the pill to Away within a few seconds; unlocking turns it back to Here and opens Home
- [ ] While locked with a task running, the Mac stays awake (`pmset -g assertions` shows the hold) and the task finishes
- [ ] On battery below the floor, the hold is released
- [ ] A `needs_you` Item while Away sends a push to the phone; while Here, it doesn't
- [ ] Server-only installs (no desktop) go Away by idle timeout
