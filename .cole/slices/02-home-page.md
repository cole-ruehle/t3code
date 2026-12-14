# 02 · home-page

Created: 2026-12-13
Modified: 2026-12-13

Home at `/` inside the existing shell, plus the sidebar Home row (with a badge) and an Items section.

## Design decisions

- **Only `/` changes.** Today `_chat.index.tsx` jumps straight into a new draft thread. With `homeV2` on, it renders `HomePage` instead. With the flag off, behavior is exactly as before. `mod+n` still starts a thread.
- **The composer on Home is the existing `ChatComposer`.** Submitting starts a thread in the most recent project, just as the old landing did. The Autonomous toggle comes in slice 04.
- **Sections:** Since you left, Needs you, Handled, In motion, Coming up. Needs you is ordered by `kind` priority (permission_review > decision > failed > invite/reply), then by age.
- **Items section in the sidebar** reuses `SidebarThreadGroup` rendering. An Item is a group header with its threads under it. This works even when the Labs thread-groups flag is off, because Item groups come from `item_threads`, not user groups.
- **Multi-environment:** Home merges `workItemsLive` across connected environments client-side, the way `createMergedIssueListAtoms` does.

## Technical requirements

- `HomePage` uses `WorkspacePageContainer`. Rows are summaries only, and the list is virtualized only if it exceeds the existing list threshold.
- Clicking a row opens the Item; until slice 03 it navigates to the primary thread.
- Keybinding command `home.open` (`g h`) and `items.next` / `items.prev` (`j`/`k`, active only on Home), registered in the command palette and `ThreadPopoutHost`.
- Sidebar Home row with a needs-you count badge (a static badge, no animation).
- All copy translated.

## Files

| Change | Path                                                                                                                                                                                                                                     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| modify | `apps/web/src/routes/_chat.index.tsx` (`homeV2` → `HomePage`)                                                                                                                                                                            |
| add    | `apps/web/src/components/home/{HomePage.tsx,HomeNeedsYou.tsx,HomeSection.tsx,homeOrdering.ts}`                                                                                                                                           |
| add    | `apps/web/src/state/workItems.ts` (merged atoms)                                                                                                                                                                                         |
| modify | `apps/web/src/components/Sidebar.tsx` (Home row; Items section before Pinned)                                                                                                                                                            |
| add    | `apps/web/src/components/sidebar/SidebarItemsSection.tsx`                                                                                                                                                                                |
| modify | `packages/contracts/src/keybindings.ts`, `packages/shared/src/keybindings.ts`                                                                                                                                                            |
| modify | `apps/web/src/shortcuts/{commandPaletteCommands.ts,chatRouteCommands.ts}`, `apps/web/src/components/CommandPalette.tsx`, `apps/web/src/components/ThreadPopoutHost.tsx`, `apps/web/src/components/settings/KeybindingsSettings.logic.ts` |
| modify | `apps/web/src/i18n/translations/*.json`                                                                                                                                                                                                  |

```mermaid
flowchart LR
  R["/ route"] -->|homeV2 on| H[HomePage]
  R -->|off| D[draft thread · upstream]
  H --> A[workItemsLive · merged envs]
  SB[Sidebar] --> HR[Home row + badge]
  SB --> IS[Items section<br/>SidebarThreadGroup]
  A --> H & HR & IS
```

## Acceptance criteria

- [ ] With `homeV2` on, `/` shows Home, and the sidebar and right panel stay as they are; with it off, `/` behaves exactly as upstream
- [ ] An Item created with MCP `item_create` appears in Needs you and the sidebar within one update, and the badge count matches
- [ ] `g h` and the command palette open Home; `j`/`k` move through Needs you
- [ ] Two connected environments show their Items together on Home
- [ ] Web check: walk Home at narrow and wide widths, in light and dark mode
