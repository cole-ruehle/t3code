# 16 · panel-split

Created: 2026-12-14
Modified: 2026-12-14

Stack two right-panel tabs vertically, such as a browser above a terminal, a diff above a terminal, or an Item above a browser. Each half keeps its own tabs.

## Design decisions

- **Two panes at most, stacked top and bottom.** More layout than that is a window manager, which is out of scope.
- **Each pane is a list of the existing surfaces.** The panel state goes from one active tab to `panes: [{ surfaceIds, activeId }, { surfaceIds, activeId }?]` plus a split ratio. Surface kinds don't change.
- **Terminals keep their own split.** A terminal tab can already hold two terminals side by side or stacked (`splitDirection` in `rightPanelStore.ts`). This slice works one level up, so two different kinds can share the panel.
- **Ways in:**
  - a tab's context menu: "Move to bottom" / "Move to top";
  - dragging a tab onto the bottom half;
  - a keybinding `panel.splitDown`.

  Closing the last tab in a pane collapses the split. Every split has a way back.

- **The split is saved per thread,** like the panel's tabs are today. Old saved state is read as a single pane.

## Technical requirements

- `rightPanelStore.ts`: add `panes` + `splitRatio`, `moveSurfaceToPane`, `setSplitRatio`, and migrate saved state (bump the storage version).
- `ChatRightPanel.tsx`: render one or two `RightPanelTabs` + `RightPanelSurfaceContent` stacks, with a resize handle between them. Reuse the existing resize handle component, and add no animation.
- Live surfaces (browser, terminal, device) must not remount when moved between panes. Check how `PersistentThreadTerminals.tsx` keeps terminals alive and apply the same approach to the preview.
- Home, Issues and pull-request panels get the same split.
- Translate the new copy.

## Files

| Change | Path                                                                                                                                                    |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| modify | `apps/web/src/rightPanelStore.ts`                                                                                                                       |
| modify | `apps/web/src/components/chat/ChatRightPanel.tsx`, `apps/web/src/components/RightPanelTabs.tsx`, `apps/web/src/components/chat/PanelLayoutControls.tsx` |
| modify | `packages/contracts/src/keybindings.ts`, `packages/shared/src/keybindings.ts`, palette/shortcut files                                                   |
| modify | `apps/web/src/i18n/translations/*.json`                                                                                                                 |

```mermaid
flowchart TB
  P[Right panel] --> T[Top pane: tabs + surface]
  P --> H[resize handle · splitRatio]
  P --> B[Bottom pane: tabs + surface]
  T -->|Move to bottom / drag| B
  B -->|last tab closed| C[collapse to one pane]
```

## Acceptance criteria

- [ ] Browser on top and terminal below, both live, and the ratio can be resized
- [ ] Two terminal tabs stacked, each with its own shell
- [ ] Moving a browser between panes doesn't reload the page; moving a terminal doesn't restart its shell
- [ ] Closing the last tab in a pane returns to one pane
- [ ] Reloading restores the split for that thread
