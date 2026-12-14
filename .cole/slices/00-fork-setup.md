# 00 · fork-setup

Created: 2026-12-13
Modified: 2026-12-13

Get the fork running locally, add the `homeV2Enabled` flag, and set up the fork's own database so later slices can add tables without colliding with upstream migrations.

## Design decisions

- **A separate SQLite file for fork tables:** `handled.sqlite`, next to `statev2.sqlite` in the server's state dir.
  - The upstream migrator in `apps/server/src/persistence/Migrations.ts` only runs migrations numbered above the newest one already recorded.
  - It also refuses to start if the database has a migration number it doesn't know.
  - Fork migrations numbered 137+ would therefore collide with upstream's next migration. And a database written by the fork would stop a plain upstream build from starting.
  - Its own file with its own migration list avoids both problems. Fork tables never join against orchestration tables; they store ids only.
- **One flag, `homeV2Enabled`,** in client settings (Labs). When it's off, the app is exactly upstream. It defaults to on in my fork.
- **`upstream` remote, synced weekly.** Every slice branches from `main` right after a sync.

## Technical requirements

- `vp` installed, `vp i` succeeds, and `vp run dev` serves with state in `~/.t3/dev`.
- `HandledDatabase` service: opens `handled.sqlite` with the same SQLite client as `Sqlite.ts`, runs its own `Migrator.fromRecord`, and is provided in `server.ts`.
- Migration `001_Init` creates only a `handled_meta` table (proves the pipeline).
- `homeV2Enabled: boolean` in `ClientSettingsSchema` (default `true` in the fork), with a switch in Labs.

## Files

| Change | Path                                                                                                |
| ------ | --------------------------------------------------------------------------------------------------- |
| add    | `apps/server/src/handled/HandledDatabase.ts`                                                        |
| add    | `apps/server/src/handled/migrations/001_Init.ts`, `apps/server/src/handled/migrations.ts`           |
| modify | `apps/server/src/server.ts` (provide `HandledDatabase.layer` in `layerRuntimeCoreDependenciesBase`) |
| modify | `packages/contracts/src/settings.ts` (`homeV2Enabled` in `ClientSettingsSchema` and its defaults)   |
| modify | `apps/web/src/components/settings/LabsSettingsPanel.tsx` (switch)                                   |
| modify | `apps/web/src/i18n/translations/*.json` (label)                                                     |
| add    | `.cole/design.md` (architecture diagram, kept current per slice)                                    |

```mermaid
flowchart LR
  S[server.ts] --> HDB[HandledDatabase]
  HDB --> F[(handled.sqlite<br/>own migrations)]
  S --> SQL[Sqlite.ts]
  SQL --> U[(statev2.sqlite<br/>upstream migrations)]
  W[Labs settings] -->|homeV2| CS[ClientSettings]
```

## Acceptance criteria

- [x] `vp run dev` starts, and the pairing URL signs in
- [x] `handled.sqlite` exists in `~/.t3/dev` with `handled_meta`; `statev2.sqlite`'s migration head is unchanged
- [ ] Toggling `homeV2Enabled` in Labs persists across reloads
- [ ] `git fetch upstream && git merge upstream/main` runs clean
