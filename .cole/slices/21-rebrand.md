# 21 · rebrand

Created: 2026-12-26
Modified: 2026-12-26

Everywhere the app shows its own name, ColeCode says "ColeCode", not "T3 Code".

## Design decisions

- **Swap the name where text is loaded, not in every string.**
  - About 176 web strings, 57 mobile strings and the desktop shell's strings say "T3 Code", each translated into 11 locales.
  - Editing each one would conflict with every upstream merge.
  - Instead, each app's translation loader replaces "T3 Code" with the app's base name (`APP_BASE_NAME` on web; the equivalent on mobile and desktop) in every catalog it loads.
  - This is one small function shared by web, mobile and desktop.
- **The source locale must go through the same swap.** If gt-react renders English from source text without loading `en.json`, make English load its catalog too, or apply the swap at the render or lookup point, whichever is smallest.
  - GT does bypass catalogs for its default locale (`<T>`, `gt`, `m` all render source). A renamed build sets GT's default to `en-GB` and maps `en` to `en-US`, so English becomes a translated locale that loads `en.json` through the same loader (`gtLocaleConfig` in `packages/shared/src/brandName.ts`). Unbranded builds keep `en` as the source and load nothing.
- **Mobile keeps "T3 Code".** The mobile app has no fork brand (its name comes from `app.config.ts`), so its loader is unchanged.
- **Literals outside the catalogs** get fixed one by one. These include the HTML page title and manifest, Electron window titles, dialogs, notifications and the tray, and user-visible server strings such as notification titles and error text shown in the UI. Use the brand name already available at each place (the desktop's `environment.branding.baseName`, the web's `APP_BASE_NAME`). Never hard-code "ColeCode".
- **Not changed:**
  - "T3 Connect" and "T3 Chat", which are names of T3's services
  - code comments and tests
  - `docs/`
  - legal and licence text, and t3.codes URLs
  - provider names
  - text that models read (MCP tool descriptions, agent instructions), which needs evals per AGENTS.md
- **Upstream builds are unchanged.** Every swap reads the brand name, so an unbranded build still says "T3 Code".

## Files

| Change | Path                                                                                                                                                                |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| add    | a shared brand-swap helper (for example `packages/shared/src/brandName.ts`) + test                                                                                  |
| modify | `apps/web/src/i18n/initializeI18n.ts`, `apps/mobile/src/i18n/I18nProvider.tsx`, `apps/desktop/src/i18n/messages.ts`                                                 |
| modify | literal "T3 Code" in user-visible places that aren't translated (web `index.html`/manifest, desktop window/dialog/menu/notification code, server notification text) |

```mermaid
flowchart LR
  CAT[translations/*.json] --> LOAD[loader]
  BRAND[APP_BASE_NAME = ColeCode] --> LOAD
  LOAD -->|"T3 Code" → ColeCode| UI[every string, every locale]
```

## Acceptance criteria

- [x] Settings, the welcome page, Automations, dialogs and toasts say ColeCode in English and in one other locale
- [ ] The macOS menu bar, About panel, window title and notifications say ColeCode
- [x] "T3 Connect" still reads "T3 Connect"
- [x] An unbranded build still says T3 Code
