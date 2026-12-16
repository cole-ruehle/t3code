# 17 · panel-hotkeys

Created: 2026-12-16
Modified: 2026-12-16

Open, fill and split the right panel from the keyboard alone, with one key that does the obvious thing.

## Today

| Key                 | Does                                                                                   |
| ------------------- | -------------------------------------------------------------------------------------- |
| `⌘⌥B`               | toggle the right panel                                                                 |
| `⌘T`                | open the "+" add menu, **only while the panel is open** and the terminal isn't focused |
| `⌘J` / `⌘⇧J` / `⌘D` | toggle terminal / browser / diff                                                       |
| `⌘⇧\`               | move the active tab to the other pane (slice 16)                                       |

`⌘D` is taken by diff (and by split-terminal inside a terminal), so this slice doesn't use it.

## Design decisions

- **One key, `⌘T`, does all of it:**
  - **Panel closed:** open the panel with the add menu showing.
  - **Panel open, no menu showing:** show the add menu in the focused pane, as today.
  - **Add menu already showing:** pressing `⌘T` again switches the menu to **"add below"**. Whatever is picked next opens in a new bottom pane. With two panes already, it targets the other pane.
- **Single-letter picks inside the add menu:** **B** browser, **T** terminal, **D** diff, **F** files, **P** pull requests, **I** issues, **S** subagents, **E** device; only kinds that exist and are available show. Each letter is shown beside its row. `Esc` closes the menu and doesn't open the panel.
- So "browser above terminal" is `⌘T B ⌘T ⌘T T`, or `⌘T B` then `⌘T ⌘T T`.
- `⌘T` keeps working when the browser page has focus. That means forwarding the key the same way slice 16 does for `⌘⇧\`.
- Inside a focused terminal, `⌘T` is left alone (shells use it). `⌘⌥B` still toggles.
- Everything stays remappable in Settings → Keybindings. If I want `⌘D` instead, I can rebind diff and take it.

## Technical requirements

- `rightPanel.new`: drop the `rightPanelOpen` condition. When the panel is closed, open it first and show the add menu.
- Add-menu state gains a `target: "focused" | "below"`. A second `rightPanel.new` while the menu is open toggles `target`, and the menu shows "Add below" in its header. Picking with `below` calls the existing open action followed by `moveSurfaceToPane` (slice 16), or opens straight into the bottom pane if that's simpler in the store.
- Letter shortcuts are handled while the menu is open and don't leak to the page. There's one place that maps letters to kinds.
- Command palette entries: "Add panel tab" and "Add panel tab below".
- Translate the new copy.

## Files

| Change | Path                                                                                                                    |
| ------ | ----------------------------------------------------------------------------------------------------------------------- |
| modify | `packages/shared/src/keybindings.ts` (`rightPanel.new` `when`)                                                          |
| modify | `apps/web/src/components/RightPanelTabs.tsx` (add menu: target, letters, opening from a closed panel)                   |
| modify | `apps/web/src/rightPanelStore.ts` (open into the bottom pane)                                                           |
| modify | `apps/web/src/components/chat/ChatRightPanel.tsx` or the route that owns the closed-panel state                         |
| modify | preview key forwarding, palette and shortcut files, `apps/web/src/i18n/translations/*.json`, `docs/user/keybindings.md` |

```mermaid
stateDiagram-v2
  [*] --> Closed
  Closed --> Menu: ⌘T (opens panel)
  Open --> Menu: ⌘T
  Menu --> MenuBelow: ⌘T again
  MenuBelow --> Menu: ⌘T again
  Menu --> Open: letter → tab in focused pane
  MenuBelow --> Open: letter → tab in new bottom pane
  Menu --> Open: Esc
  MenuBelow --> Open: Esc
```

## Acceptance criteria

- [ ] With the panel closed, `⌘T B` opens the panel with a browser, and nothing else is clicked
- [ ] `⌘T ⌘T T` adds a terminal below the browser
- [ ] `⌘T` works while the browser page has focus; inside a terminal it is left to the shell
- [ ] Letters show in the menu and match what opens; unavailable kinds aren't listed
- [ ] `Esc` closes the menu without changing anything
