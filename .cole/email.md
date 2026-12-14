# Email integration + meeting invites

Created: 2026-12-13
Modified: 2026-12-13

## Goal

Emails that need my reply get a drafted answer, the same way Slack does, using the same Item, right-panel tab, and Library. Meeting invites arrive by email, so they become `invite` Items with accept/decline. That gives me meeting triggers before any Calendar API work.

## Accounts

| Account                  | API             | v1?            | Notes                                                                                       |
| ------------------------ | --------------- | -------------- | ------------------------------------------------------------------------------------------- |
| Personal Gmail           | Gmail API       | **Yes, first** | My own Google Cloud OAuth client                                                            |
| MIT / work Microsoft 365 | Microsoft Graph | Second         | Tenant may require admin consent for `Mail.ReadWrite` / `Mail.Send`. Check before building. |
| Anything else            | IMAP + SMTP     | Fallback only  | App password; no server-side drafts sync beyond IMAP `APPEND` to Drafts                     |

## Flow

```mermaid
sequenceDiagram
  participant Mail as Gmail / Graph
  participant Intake as EmailIntake
  participant Triage
  participant Draft
  participant Item as ItemService
  participant Me

  Intake->>Mail: history.list since historyId (every 60s + on wake)
  Mail-->>Intake: new messages
  Intake->>Intake: drop by headers/labels (List-Unsubscribe, Promotions, no-reply, notifications)
  Intake->>Mail: threads.get (full thread, quoted text stripped)
  Intake->>Triage: thread (wrapped as untrusted)
  Triage-->>Intake: drop | fyi | needs_reply | invite | task
  Intake->>Draft: needs_reply / invite
  Draft-->>Item: draft + attachments + provenance
  Item->>Mail: drafts.create in thread (mirror)
  Me->>Item: edit + Send
  Item->>Mail: drafts.update + drafts.send
```

## Key decisions

- **Polling, not push.** Gmail push needs a Google Cloud Pub/Sub topic and a public endpoint. A `history.list` poll every 60 s (plus a catch-up on wake) is cheap, needs no inbound URL, and works behind any connection mode. Graph uses `delta` queries the same way.
- **Drafts are mirrored as real email drafts.** The draft also appears in Gmail's Drafts, in the right thread, so I can send it from my phone's mail app too. If I send it from Gmail, intake sees the sent message and marks the Item done.
- **Attachments.**
  - Incoming attachment names are shown. Their content is read only if I save the thread to the Library.
  - A draft can attach Library references (e.g. a deck PDF). The chip is shown on the draft, and I can remove it before sending.
- **Meeting invites.**
  - A `text/calendar` part with `METHOD:REQUEST` becomes an `invite` Item with when, where and who.
  - Conflicts are checked against other invites already accepted by email. Real free/busy comes later with the Calendar API.
  - Actions: Accept, Maybe, Decline, Propose new time, Draft prep notes.
  - The response is an iCalendar `REPLY` sent from my account, with an optional note.
- **Triage drops a lot.** Mailing lists (`List-Unsubscribe`), Gmail categories (Promotions, Social, Updates), `no-reply` senders, and notification mail from GitHub, CI and the like are all dropped. "Why was this dropped?" appears in Automations.
- **Untrusted content.** Email bodies are the highest-risk prompt-injection surface. They are wrapped the same way as Slack. The draft agent can only read the Library and propose drafts. Links in emails are never fetched automatically.
- **Google OAuth gotcha.** An OAuth app left in "Testing" status gets refresh tokens that expire after 7 days. Set the personal client to "In production" (unverified is fine for my own account; Google shows a warning screen once). Scope: `gmail.modify` (read, draft, send, labels).

## Shape in the codebase

- `packages/comm-email`: `EmailProvider` interface (`listChanges`, `getThread`, `createDraft`, `updateDraft`, `sendDraft`, `replyToInvite`), with Gmail and Graph adapters.
- `apps/server/src/comms/email/`: OAuth connect (reusing the MCP OAuth client code), tokens in `ServerSecretStore`, `EmailIntake` (cursor and dedupe by `messageId`), dispatch to triage.
- Contracts: `EmailAccount`, `email.connect/disconnect/status`, `email.threadContext`. Replies and invites go through `items.act`.
- UI:
  - Automations → Sources: one Email card per account (status, watched labels, recent log).
  - Item tab: the email thread with subject, recipients and attachment chips.

## Acceptance criteria

- [ ] Connect Gmail. A direct email gets a draft within 2 min, and the draft is visible in Gmail Drafts in the same thread
- [ ] Newsletters, promotions and notification mail never create Items, and each has a visible drop reason
- [ ] Send from the app replies in-thread from my account. Sending the mirrored draft from Gmail marks the Item done
- [ ] An invite email creates an `invite` Item. Accept sends a proper `REPLY` and the organizer sees me as accepted
- [ ] A draft can attach a Library file, and I can remove it before sending

## Open questions

- Is the MIT account Microsoft 365, and does it allow user consent for mail scopes?
- Should email drafts be mirrored by default, or only on request?
