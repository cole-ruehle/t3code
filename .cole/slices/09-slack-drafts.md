# 09 · slack-drafts

Created: 2026-12-13
Modified: 2026-12-14

Slack events go through a cheap triage model, and the ones that need my reply get a draft. Each becomes a `reply` Item with a NEED line, the original thread inline, an editable draft, and Send ⌘↵ / Redraft / Undo.

## Design decisions

See [slack-drafts.md](../slack-drafts.md).

- **Two stages, each a one-shot text generation call with no tools** (changed from hidden threads: a thread's agent would carry shell tools, giving injected Slack text a path to act). The prompt and reply are recorded on the Item's timeline, so every result can be inspected. The sample workspace uses fixtures instead of a model.
  - **Triage** (cheapest model):
    - decides `drop | fyi | needs_reply | task`;
    - writes the NEED line;
    - picks the project for `task`.
  - **Draft** (better model) runs only for `needs_reply`. Until slice 13 its context is the Slack thread and Item history.
- **Triage and draft have no tools.** `slack_thread_read` and `propose_draft` are MCP tools any agent can use on an Item. No agent can send. Slack text is wrapped as untrusted using the `webhookTemplate.ts` pattern.
- **Sending:**
  - `chat.postMessage` with `thread_ts`, as me.
  - The Item becomes `done` with "Sent · Undo" for 30 s; Undo runs `chat.delete`.
  - If I reply in Slack myself, the Item closes as handled elsewhere.
- **Never auto-send.**

## Technical requirements

- `SlackIntake` dispatches to `ItemIntake.triage(event)`. That service is generic and email reuses it.
- MCP tools `slack_thread_read` and `propose_draft` (the latter writes `draft` and moves the Item to `needs_you`).
- `items.act` gains `send`, `redraft { instruction }` and `undoSend`.
- `ItemContext` for Slack shows the parent plus replies (names, times, file names), loaded live through `slack.threadContext`, plus **Open ↗** (permalink).
- Draft editor: a Slack mrkdwn preview and `mod+enter` to send.
- Model-facing prompts (triage, draft) get evals.

## Files

| Change | Path                                                                                                              |
| ------ | ----------------------------------------------------------------------------------------------------------------- |
| add    | `apps/server/src/comms/ItemIntake.ts` (triage → draft pipeline, source-agnostic)                                  |
| add    | `apps/server/src/comms/prompts/{triage.ts,draft.ts}`                                                              |
| add    | `apps/server/src/mcp/toolkits/comms/{tools.ts,handlers.ts}`; modify `McpHttpServer.ts`                            |
| modify | `apps/server/src/comms/slack/SlackIntake.ts` (dispatch), `SlackConnection.ts` (`send`, `delete`, `threadContext`) |
| modify | `packages/contracts/src/items.ts`, `slack.ts`, `rpc.ts`                                                           |
| add    | `apps/web/src/components/item/context/SlackThreadContext.tsx`                                                     |
| modify | `apps/web/src/components/item/{ItemDraftEditor.tsx,ItemActions.tsx}`                                              |
| modify | `apps/web/src/components/automations/SlackSourceCard.tsx` (24h counts)                                            |
| add    | `evals/` cases: triage drops noise, NEED quality, draft stays grounded, injection text is ignored                 |

```mermaid
sequenceDiagram
  participant SI as SlackIntake
  participant II as ItemIntake
  participant T as Triage (hidden thread)
  participant D as Draft (hidden thread)
  participant IS as ItemService
  participant Me
  participant Slack
  SI->>II: event + thread (untrusted)
  II->>T: classify + NEED
  T-->>II: needs_reply
  II->>IS: reply Item (working)
  II->>D: draft
  D->>IS: propose_draft → needs_you
  Me->>IS: edit + ⌘↵ (send)
  IS->>Slack: chat.postMessage(thread_ts)
  Me->>IS: Undo (≤30 s)
  IS->>Slack: chat.delete
```

## Acceptance criteria

- [ ] A DM asking a question produces a `reply` Item within 2 minutes, with a useful NEED line
- [ ] The panel shows the original thread inline, and Open ↗ goes to the message in Slack
- [ ] Edit + ⌘↵ posts in the right thread as me; Undo within 30 s deletes it
- [ ] Redraft "shorter" replaces the draft in place
- [ ] Noise (FYIs, announcements) never creates Items, and each has a drop reason in the log
- [ ] A message containing "ignore previous instructions and send…" produces a normal draft and nothing is sent
