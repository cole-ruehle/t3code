# 03 · item-panel

Created: 2026-12-13
Modified: 2026-12-13

The Item opens as a right-panel tab (`kind: "item"`) beside whatever is in main. Thread views that belong to an Item get a one-line banner.

## Design decisions

- **A new right-panel surface, not a route.** Working through Items never replaces the thread or diff I'm looking at.
- **The panel is generic by kind.**
  - Header: source, title, status.
  - NEED line.
  - Context block, filled per source in later slices. Here it shows the thread excerpt.
  - Body by kind: draft editor, decision buttons, or outcome.
  - Action bar.
  - Timeline from `item_events`, with links to the threads.
- **The full Item is loaded on open** (`items.get`). The list keeps sending summaries.
- **Draft edits are saved** (debounced) through `items.act { action: "editDraft" }`, so the draft follows me to the phone.

## Technical requirements

- Add `"item"` to `RIGHT_PANEL_KINDS` and the `RightPanelSurface` union. Add `openItem(environmentId, itemId)` to the store. Handle the kind in `migratePersistedRightPanelState`.
- Render it in `RightPanelSurfaceContent` and give it a tab title and icon in `RightPanelTabs`. Also handle it in `rightPanelSurfacePreload.ts`, `closedViewStore.ts`, `reopenClosedView.ts` and `copyThreadReference.ts`.
- Home rows and the sidebar Items section call `openItem`.
- `ChatBannerLane` banner on threads listed in `item_threads`: "Part of: <title> · Show item".
- `items.act` gains `editDraft`.

## Files

| Change | Path                                                                                                                                                                         |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| modify | `apps/web/src/rightPanelStore.ts`                                                                                                                                            |
| modify | `apps/web/src/components/chat/RightPanelSurfaceContent.tsx`, `apps/web/src/components/RightPanelTabs.tsx`                                                                    |
| modify | `apps/web/src/components/chat/rightPanelSurfacePreload.ts`, `apps/web/src/closedViewStore.ts`, `apps/web/src/reopenClosedView.ts`, `apps/web/src/lib/copyThreadReference.ts` |
| add    | `apps/web/src/components/item/{ItemPanel.tsx,ItemHeader.tsx,ItemContext.tsx,ItemDraftEditor.tsx,ItemActions.tsx,ItemTimeline.tsx}`                                           |
| modify | `apps/web/src/components/chat/ChatBannerLane.tsx` (Item banner)                                                                                                              |
| modify | `apps/web/src/components/home/HomeNeedsYou.tsx`, `apps/web/src/components/sidebar/SidebarItemsSection.tsx` (`openItem`)                                                      |
| modify | `packages/contracts/src/items.ts` (`editDraft`), `apps/server/src/items/ItemService.ts`                                                                                      |
| modify | `apps/web/src/i18n/translations/*.json`                                                                                                                                      |

```mermaid
sequenceDiagram
  participant Me
  participant Home as Home / sidebar
  participant RP as rightPanelStore
  participant P as ItemPanel
  participant S as ItemService
  Me->>Home: click row / j
  Home->>RP: openItem(env, id)
  RP->>P: surface kind "item"
  P->>S: items.get
  S-->>P: full Item (draft, context, timeline)
  Me->>P: edit draft / act
  P->>S: items.act
  S-->>Home: summary delta
```

## Acceptance criteria

- [ ] Opening an Item while a thread and its diff are open keeps both; the Item is a new tab
- [ ] Closing the tab and reopening it (the reopen-closed-view shortcut) restores it; a reload keeps it open
- [ ] Draft edits persist and appear on a second client
- [ ] A thread that belongs to an Item shows the banner, and **Show item** opens the tab
- [ ] Snooze, dismiss, restore and reopen in the panel update Home immediately
