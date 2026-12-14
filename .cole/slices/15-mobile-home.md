# 15 · mobile-home

Created: 2026-12-13
Modified: 2026-12-13

Items on the phone: a Needs you section on top of the existing mobile Home, and an Item screen where I can send, approve, answer invites and set permission rules. Push opens the Item.

## Design decisions

- **Extend, don't rename.** `apps/mobile` already has a `Home` route (the thread list, `features/home/HomeScreen.tsx`). Needs you goes at the top of it. Item is a new pushed stack screen.
- **Shared logic** comes from `packages/client-runtime` (`workItems.ts`, `presence.ts`), so the phone and web behave the same.
- **Swipe** to snooze or dismiss, with a visible Undo toast.
- **Mobile Nitro is deferred:** "not in v1", recorded in spec §10.

## Technical requirements

- `ItemScreen` handles every kind: reply (editable draft + Send), decision, permission review, invite, failed, and task outcome.
- Push notification payloads from slice 05 deep-link to `Item` with the environment and Item ids.
- Copy is translated in `apps/mobile/src/i18n`.

## Files

| Change | Path                                                                                       |
| ------ | ------------------------------------------------------------------------------------------ |
| modify | `apps/mobile/src/features/home/HomeScreen.tsx` (Needs you section)                         |
| add    | `apps/mobile/src/features/items/{ItemRouteScreen.tsx,ItemScreen.tsx,ItemRow.tsx,bodies/*}` |
| modify | `apps/mobile/src/Stack.tsx` (register `Item`)                                              |
| modify | mobile push / deep link handling for Item notifications                                    |
| modify | `apps/mobile/src/i18n/*`                                                                   |

```mermaid
flowchart LR
  PUSH[Push: item needs you] -->|deep link| IS[ItemScreen]
  HOME[Home · existing thread list] --> NY[Needs you section · new]
  NY --> IS
  IS -->|items.act| CR[client-runtime workItems]
  CR --> SRV[Server ItemService]
```

## Acceptance criteria

- [ ] A Slack draft lands while I'm away; the push opens the Item; I edit and send from the phone
- [ ] Approve and Deny on a decision unblock the run on the laptop
- [ ] Permission review works on the phone
- [ ] Swipe to snooze or dismiss shows Undo, and Undo restores the Item
- [ ] Verified with `test-t3-mobile` on iOS
