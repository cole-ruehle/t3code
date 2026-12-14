# 10 · email-gmail

Created: 2026-12-13
Modified: 2026-12-14

Connect Gmail. Direct emails that need a reply become `reply` Items through the same `ItemIntake`, and each draft is mirrored as a real Gmail draft in the thread.

## Design decisions

See [email.md](../email.md).

- **My own Google Cloud OAuth client,** set to "In production" (in "Testing", refresh tokens expire after 7 days). Scope: `gmail.modify`. The loopback OAuth flow reuses `McpClientOAuth.ts`. Tokens are stored in `ServerSecretStore`.
- **Polling, not push:** `history.list` every 60 s, plus on resume. No Pub/Sub topic and no public URL.
- **Drop rules before any model sees a message:** `List-Unsubscribe`, the Promotions/Social/Updates categories, `no-reply` senders, and known notification senders. Each drop is logged in `source_events`.
- **Mirrored drafts:** `drafts.create` in the thread; edits call `drafts.update`; Send calls `drafts.send`. If I send it from Gmail, intake sees the sent message and the Item closes.
- **`packages/comm-email`:**
  - holds the `EmailProvider` interface;
  - Gmail is the first adapter;
  - Microsoft Graph comes later, behind the same interface.

## Technical requirements

- Contracts: `EmailAccount`, RPCs `email.authorize` (returns Google's consent URL), `email.connect` (the pasted-back loopback address, or the sample inbox), `email.disconnect`, `email.status`, `email.events`, `email.sampleEvent` (dev), `email.threadContext`.
- Table `email_cursor (account, historyId)`, and `email_drafts (item_id, draft_id, revision)` for the mirrored draft. Dedupe by `messageId` in `source_events`.
- Send goes through `items.act` `send`, dispatched by the Item's source. Gmail can't unsend, so email replies have no Undo.
- Dev builds can pick "Use sample data": a stub inbox with a direct question, a newsletter, a Promotions mail, a GitHub notification, a no-reply sender, and a thread whose mirrored draft it "sends from Gmail" at the next poll.
- MCP `email_thread_read`. `propose_draft` is shared with Slack.
- `ItemContext` for email: subject, from/to/cc, the messages (quoted text collapsed), and attachment chips (names only).
- Automations → Sources: a Gmail card (connect, status, 24h counts, events log).

## Files

| Change | Path                                                                                                                                               |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| add    | `packages/comm-email/{package.json,tsconfig.json,src/index.ts,src/EmailProvider.ts,src/gmail.ts,src/dropRules.ts,src/mime.ts,src/stub.ts}` + tests |
| modify | `apps/server/package.json`                                                                                                                         |
| add    | `packages/contracts/src/email.ts`; modify `rpc.ts`, `clientRpcPermissions.ts`                                                                      |
| add    | `apps/server/src/handled/migrations/007_Email.ts`                                                                                                  |
| add    | `apps/server/src/comms/email/{EmailConnection.ts,EmailIntake.ts,EmailReplies.ts}` + test                                                           |
| modify | `apps/server/src/comms/ItemIntake.ts` (email source), `apps/server/src/mcp/toolkits/comms/*`                                                       |
| add    | `apps/web/src/components/automations/{EmailSourceCard,EmailConnectWizard}.tsx`, `apps/web/src/components/item/context/EmailThreadContext.tsx`      |
| add    | `packages/client-runtime/src/state/email.ts`, `apps/web/src/state/email.ts`                                                                        |
| modify | `apps/web/src/i18n/translations/*.json`                                                                                                            |

```mermaid
sequenceDiagram
  participant G as Gmail API
  participant EI as EmailIntake
  participant II as ItemIntake
  participant IS as ItemService
  participant Me
  loop every 60 s + on resume
    EI->>G: history.list(since historyId)
  end
  G-->>EI: new messages
  EI->>EI: drop rules → source_events
  EI->>II: thread (untrusted)
  II->>IS: reply Item + draft
  IS->>G: drafts.create (in thread)
  Me->>IS: edit + send
  IS->>G: drafts.update + drafts.send
```

## Acceptance criteria

- [ ] Gmail connects, and the connection still works 8 days later (the client is in production)
- [ ] A direct question email gets a `reply` Item within 2 minutes, and the draft shows in Gmail Drafts in the same thread
- [ ] Newsletters, promotions and GitHub notification emails never create Items, and each has a drop reason
- [ ] Send from the app replies in-thread; sending the mirrored draft from Gmail closes the Item
