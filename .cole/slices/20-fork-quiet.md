# 20 · fork-quiet

Created: 2026-12-26
Modified: 2026-12-26

ColeCode stops nudging me on T3's behalf and stops sending usage data to T3.

## Design decisions

- **Remove, don't add switches.** These exist to serve upstream T3, not someone running a personal fork, so the fork drops them. Each removal stays small and local, so later upstream merges conflict as little as possible.
- **Analytics is off unless I opt in.**
  - `AnalyticsService` is enabled only when `T3CODE_TELEMETRY_ENABLED=1` (or `true`). The existing opt-outs keep working.
  - The welcome page's "collects pseudonymous usage data" notice goes, because it is no longer true.
  - The Labs "Agent feedback" setting goes on web and mobile. Its reports travel through analytics to the T3 team, so with analytics off it would do nothing.
- **Removed:**
  - The GitHub star toast: its component, the send counter in `useComposerSend`, and the startup sync in `appInit`.
  - The mobile app promo: the App Store / Google Play row in About, and the "Use T3 Code on your phone" panel on the welcome page.
  - "Created in [T3 Code](https://t3.codes)." in the READMEs of new projects.
- **Kept:**
  - T3 Connect sign-in prompts. They're inert without Connect config and are needed if I set Connect up.
  - The desktop updater. It has no feed, so it's inert.
  - Mobile OTA updates (I don't build mobile).
  - Provider CLI update checks.
  - Functional toasts.
  - Legal and docs links.
- **Settings fields stay in contracts.** For example, `githubStarPromptDismissed` and the feedback mode keep their fields so old `settings.json` files still decode. Only the UI and behaviour go.

## Files

| Change | Path                                                                                                                                          |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| delete | `apps/web/src/components/GitHubStarPrompt.tsx` (and its test, if any)                                                                         |
| modify | `apps/web/src/components/chat/useComposerSend.ts`, `apps/web/src/appInit.tsx`, and wherever the star prompt is mounted                        |
| modify | `apps/web/src/components/settings/SettingsPanels.tsx`, `apps/web/src/components/onboarding/WelcomePage.tsx`, `LabsSettingsPanel.tsx`          |
| modify | `apps/mobile/src/features/settings/ThreadSettingsSections.tsx`                                                                                |
| modify | `apps/server/src/telemetry/AnalyticsService.ts`, `apps/server/src/project/ManagedProjectFolders.ts`, `docs/user` text that becomes inaccurate |
| modify | translations (remove unused keys)                                                                                                             |

```mermaid
flowchart LR
  subgraph Before
    S1[send ×5] --> STAR[star toast]
    BOOT1[server start] --> ING[ingest.t3.codes]
  end
  subgraph After
    S2[send] --> X[nothing]
    BOOT2[server start] -->|T3CODE_TELEMETRY_ENABLED=1 only| ING2[ingest.t3.codes]
  end
```

## Acceptance criteria

- [x] No star toast after many sends
- [x] With no env set, the server sends no analytics. A test covers the default-off case.
- [x] No mobile app row in About and no phone panel or telemetry notice on the welcome page
- [x] No Agent feedback row in Labs (web and mobile)
- [x] New project READMEs don't mention T3 Code
- [x] Old settings files still load
