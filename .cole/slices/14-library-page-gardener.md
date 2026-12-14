# 14 · library-page-gardener

Created: 2026-12-13
Modified: 2026-12-13

The Library utility page: search, what's stored (by collection, with sizes), and health. The gardener is a scheduled task that keeps the Library limited to what's still relevant and true, and asks before deleting anything.

## Design decisions

- **A utility page like Issues:** a sidebar footer icon, `/library`, and the tabs **Search**, **What's stored** and **Health**.
- **What's stored:**
  - Totals and a per-collection breakdown: references, chunks, memories, bytes, tokens, embedding model.
  - Drag files or a folder onto a collection to add them.
  - Move, edit, delete, and "where was this used".
- **Health lists:** never used, unused for 90 days, stale sources (hash drift), low confidence, near-duplicates, and contradictions.
- **The gardener runs as a scheduled task** (weekly, under the unattended policy) and works through the MCP tools:
  - Merges and re-verifies on its own, with undo.
  - Deletions and contradiction fixes become one `decision` Item with a list ("Remove 6 stale memories about the old on-call rotation?").
  - Each run writes a report: kept, merged, removed, and the size before and after.
- **Deletes are permanent,** but go through the Item first. Merges keep the originals for 30 days for undo.

## Technical requirements

- `LibraryService.health()` returns candidate sets. Near-duplicate detection uses vector similarity over 0.92 within a collection.
- MCP `library_health` and `library_merge`. Deletion proposals go through `item_create(kind: decision)` with a typed payload.
- `items.act` approving a prune runs the deletes. Partial approval (unchecking some) is supported.
- A preset scheduled task, "Library gardener", is offered from Health (not created silently).

## Files

| Change | Path                                                                                                                                      |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| add    | `apps/web/src/routes/_chat.library.tsx`                                                                                                   |
| add    | `apps/web/src/components/library/{LibraryPage.tsx,LibrarySearchTab.tsx,LibraryStoredTab.tsx,LibraryHealthTab.tsx,CollectionDropZone.tsx}` |
| modify | `apps/web/src/components/sidebar/SidebarChrome.tsx` (Library icon), keybinding/palette files (`library.open`)                             |
| modify | `apps/server/src/library/LibraryService.ts` (`health`, `merge`, `undoMerge`)                                                              |
| modify | `apps/server/src/mcp/toolkits/library/*`, `packages/contracts/src/library.ts`                                                             |
| add    | `apps/server/src/library/gardenerPreset.ts` (task prompt + schedule) + eval                                                               |
| add    | `apps/web/src/components/item/ItemPruneBody.tsx`                                                                                          |
| add    | `packages/client-runtime/src/state/library.ts`                                                                                            |
| modify | `apps/web/src/i18n/translations/*.json`                                                                                                   |

```mermaid
sequenceDiagram
  participant Sch as Scheduled task (weekly)
  participant G as Gardener agent
  participant L as LibraryService
  participant IS as ItemService
  participant Me
  Sch->>G: run (unattended)
  G->>L: library_stats + library_health
  G->>L: library_merge (auto, undoable)
  G->>IS: decision Item: prune list
  Me->>IS: approve (some unchecked)
  IS->>L: delete approved
  G->>IS: item_complete: report before/after
```

## Acceptance criteria

- [ ] The Library page shows totals and per-collection sizes that match after adding a folder
- [ ] Health lists stale and duplicate entries from a seeded corpus
- [ ] The gardener proposes a prune on Home; approving part of it deletes only the checked entries, and the size shrinks
- [ ] A merge can be undone from Handled
