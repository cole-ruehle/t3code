# 18 · installable-fork

Created: 2026-12-21
Modified: 2026-12-21

A packaged DMG of the fork installs beside the official app instead of over it, with its own data.

## Design decisions

- **Own identity:**
  - App id `com.t3tools.t3code-fork`
  - Product name "T3 Code Fork"
  - Electron profile `t3code-fork`

  macOS treats it as a separate app, so the official T3 Code keeps working.

- **Own home:** a packaged build defaults to `~/.t3-fork`, so the fork never opens `~/.t3/userdata`, the official app's live database.
  - Dev builds keep `~/.t3/dev`.
  - `T3CODE_HOME` still overrides both.
- **No auto-update:** a local build has no publish feed, so nothing replaces the fork with upstream. Update by pulling `main` and rebuilding.
- **Unsigned:** first launch needs right-click → Open, or clearing the quarantine flag.

## Files

| Change | Path                                                                                                         |
| ------ | ------------------------------------------------------------------------------------------------------------ |
| modify | `apps/desktop/src/app/{DesktopStatePaths,DesktopEnvironment,DesktopEarlyElectronStartup,DesktopUserData}.ts` |
| modify | `apps/desktop/package.json`, `scripts/build-desktop-artifact.ts`                                             |
| modify | desktop identity tests                                                                                       |

```mermaid
flowchart LR
  DMG[T3 Code Fork.app] -->|baseDir| H[~/.t3-fork/userdata]
  OFF[T3 Code.app] -->|baseDir| U[~/.t3/userdata]
  DEV[vp run dev:desktop] --> D[~/.t3/dev]
```

## Acceptance criteria

- [ ] `vp run dist:desktop:dmg:arm64` produces a DMG named T3 Code Fork
- [ ] Installed beside the official app; both open
- [ ] The fork writes only under `~/.t3-fork`
