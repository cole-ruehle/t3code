# 11 · email-invites

Created: 2026-12-13
Modified: 2026-12-13

Meeting invites that arrive by email (`text/calendar`, `METHOD:REQUEST`) become `invite` Items with Accept / Maybe / Decline / Propose new time / Draft prep notes. Invites show under Coming up on Home.

## Design decisions

- **No Calendar API yet.** The invite email carries everything needed: time, place, organizer, attendees and the UID.
- **The reply is an iCalendar `REPLY`,** sent from my account as a reply to the invite, so the organizer's calendar updates. An optional note goes in the body.
- **Conflicts** are checked only against invites I've accepted through T3. The panel calls them "known conflicts".
- **Draft prep notes** spawns a `task` Item that searches my context and writes notes (grounded once the Library exists).
- **Updates and cancellations** (`METHOD:REQUEST` with a higher `SEQUENCE`, and `METHOD:CANCEL`) update or close the existing Item. They're matched by UID.

## Technical requirements

- `comm-email`: `parseInvite(ics)` and `buildReply(invite, partstat, note)` as pure functions, with tests against real Google and Outlook invite fixtures.
- Table `invites (uid, itemId, start, end, partstat, sequence)`.
- `items.act` gains `accept`, `tentative`, `decline` and `proposeTime { start, end }`.
- The panel body for invites: when (in my timezone), where/link, organizer, attendees, known conflicts, and the actions.
- Home's Coming up lists accepted invites for the next 48h.

## Files

| Change | Path                                                                  |
| ------ | --------------------------------------------------------------------- |
| add    | `packages/comm-email/src/ics.ts` + fixtures/tests                     |
| add    | `apps/server/src/handled/migrations/006_Invites.ts`                   |
| add    | `apps/server/src/comms/email/InviteService.ts`                        |
| modify | `apps/server/src/comms/email/EmailIntake.ts` (detect `text/calendar`) |
| modify | `packages/contracts/src/items.ts`                                     |
| add    | `apps/web/src/components/item/ItemInviteBody.tsx`                     |
| modify | `apps/web/src/components/home/HomePage.tsx` (Coming up)               |
| modify | `apps/web/src/i18n/translations/*.json`                               |

```mermaid
flowchart LR
  M[Invite email] --> EI[EmailIntake]
  EI -->|text/calendar REQUEST| INV[InviteService.parse]
  INV --> IS[invite Item]
  IS --> P[Panel: Accept / Maybe / Decline / Propose]
  P -->|act| INV2[InviteService.reply]
  INV2 -->|iCal REPLY| G[Gmail send]
  EI -->|CANCEL / new SEQUENCE| INV
```

## Acceptance criteria

- [ ] A Google Calendar invite and an Outlook invite each create an `invite` Item with the right time in my timezone
- [ ] Accept updates the organizer's calendar to "accepted" (checked from a second account)
- [ ] An updated time updates the Item; a cancellation closes it
- [ ] Draft prep notes creates a task Item that ends with notes linked to the invite
