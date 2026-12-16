# Slices

Created: 2026-12-13
Modified: 2026-12-13

The build plan for [spec.md](../spec.md), cut into vertical slices. Each slice:

- runs end to end (contracts → server → web, plus mobile where noted);
- is usable on its own;
- gets its own branch `feature/<slug>`, which merges only after I approve it.

Each slice doc lists its decisions, requirements, the files it adds and touches, a diagram, and acceptance criteria.

## Order

```mermaid
flowchart LR
  S0[00 fork-setup] --> S1[01 items-core]
  S1 --> S2[02 home-page]
  S2 --> S3[03 item-panel]
  S3 --> S4[04 autonomous-tasks]
  S4 --> S5[05 presence-away]
  S5 --> S6[06 permission-ledger]
  S6 --> S7[07 unattended-runs]
  S3 --> S8[08 slack-connect]
  S8 --> S9[09 slack-drafts]
  S3 --> S10[10 email-gmail]
  S10 --> S11[11 email-invites]
  S9 & S10 --> S12[12 library-core]
  S12 --> S13[13 library-references]
  S13 --> S14[14 library-page-gardener]
  S2 --> S15[15 mobile-home]
  S3 --> S16[16 panel-split]
  S16 --> S17[17 panel-hotkeys]
```

| #   | Slice                                                | Branch                          | What I can do when it merges                                                                                   | Spec                               |
| --- | ---------------------------------------------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| 00  | [fork-setup](00-fork-setup.md)                       | `feature/fork-setup`            | Run the fork locally, with the `homeV2` flag                                                                   | [local-dev](../local-dev.md)       |
| 01  | [items-core](01-items-core.md)                       | `feature/items-core`            | Items exist on the server, over RPC and MCP                                                                    | §3, §8, §9                         |
| 02  | [home-page](02-home-page.md)                         | `feature/home-page`             | Open Home at `/`, with the sidebar Home row, the Items section and Needs you                                   | §4, §5                             |
| 03  | [item-panel](03-item-panel.md)                       | `feature/item-panel`            | Open an Item in the right panel, act on it, and see the thread banner                                          | §4, §5                             |
| 04  | [autonomous-tasks](04-autonomous-tasks.md)           | `feature/autonomous-tasks`      | Composer → Autonomous creates a `task` Item that ends `done` or `needs_you`; approvals become `decision` Items | §7                                 |
| 05  | [presence-away](05-presence-away.md)                 | `feature/presence-away`         | Away/Here pill, screen lock = Away, keep-awake while Away, push when Away                                      | §5, §7                             |
| 06  | [permission-ledger](06-permission-ledger.md)         | `feature/permission-ledger`     | Allow / Ask / Deny rules, mode-aware tool filtering, auto-deny timeout, Permission review                      | §7                                 |
| 07  | [unattended-runs](07-unattended-runs.md)             | `feature/unattended-runs`       | Preamble, retries, real outcomes, and the scheduled-task fixes                                                 | §7, audit                          |
| 08  | [slack-connect](08-slack-connect.md)                 | `feature/slack-connect`         | Connect Slack from Automations; events arrive and are logged                                                   | [slack-drafts](../slack-drafts.md) |
| 09  | [slack-drafts](09-slack-drafts.md)                   | `feature/slack-drafts`          | Triage + drafts → `reply` Items; send/undo from the panel                                                      | [slack-drafts](../slack-drafts.md) |
| 10  | [email-gmail](10-email-gmail.md)                     | `feature/email-gmail`           | Gmail drafts as `reply` Items, mirrored to Gmail Drafts                                                        | [email](../email.md)               |
| 11  | [email-invites](11-email-invites.md)                 | `feature/email-invites`         | Invite emails → `invite` Items with accept/decline                                                             | [email](../email.md)               |
| 12  | [library-core](12-library-core.md)                   | `feature/library-core`          | LanceDB + local embeddings + memories over MCP                                                                 | [memory](../memory.md)             |
| 13  | [library-references](13-library-references.md)       | `feature/library-references`    | Save threads and docs as references with encoded meaning; grounded drafts                                      | [memory](../memory.md)             |
| 14  | [library-page-gardener](14-library-page-gardener.md) | `feature/library-page-gardener` | Library page with stats and health; gardener prune proposals                                                   | [memory](../memory.md)             |
| 15  | [mobile-home](15-mobile-home.md)                     | `feature/mobile-home`           | Home and the Item screen on the phone                                                                          | §10                                |
| 16  | [panel-split](16-panel-split.md)                     | `feature/panel-split`           | Stack two right-panel tabs, e.g. browser above terminal                                                        | —                                  |
| 17  | [panel-hotkeys](17-panel-hotkeys.md)                 | `feature/panel-hotkeys`         | ⌘T opens the panel and its add menu; ⌘T again adds below; letters pick the kind                                | —                                  |

Later and not sliced yet: Microsoft 365 mail, the Calendar API, auto-handle rules.

**First testable milestone:** slices 00–04, which give Home with real Items from autonomous tasks and agent approvals, with no Slack or email needed.
**The "come back to answers" milestone:** slices 05–09.

## Per-slice workflow

1. **Define:** the slice doc is written before any code, and I review it.
2. **Build:** on `feature/<slug>`, branched from an up-to-date `main` (`git fetch upstream && git merge upstream/main` first).
3. **Test:** focused tests with `vp test run <files>`. New tests only where they clear the repo's keep bar ([15_testing.md](../../docs/internals/15_testing.md)).
4. **Check:** `vp run check <paths>`, then `vp run check:changed`, with zero errors.
5. **Simplify:** `/simplify`.
6. **Review:** `/code-review`, looping until clean.
7. **Try it:** one pass in the real app (`test-t3-app` with the Replay (dev) provider), walking the acceptance criteria.
8. **Approve and merge:** only after my sign-off. Then bump `Modified`, tick the criteria, and update [design.md](../design.md).

## Rules that apply to every slice

- **Additive:** new code goes in new directories. Existing files change only at the seams named in each doc. Everything new sits behind `homeV2`.
- **Contracts first:** wire types go in `packages/contracts`. List payloads are summaries; heavy fields load on open.
- **Agents are users too:** every user action is a service method, reachable by RPC and MCP.
- **Reverse states:** every action has an undo or a way back, and its state is visible.
- **i18n:** all new copy goes in `apps/web/src/i18n/translations` (and in mobile for slice 15).
- **Never:** touch `~/.t3/userdata`, set `VITE_HTTP_URL`/`VITE_WS_URL`, or kill processes by pattern.
