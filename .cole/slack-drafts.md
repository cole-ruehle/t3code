# Slack integration + drafts

Created: 2026-12-13
Modified: 2026-12-13

## Goal

A real Slack integration in T3 Code. Messages that need my reply (DMs, @mentions, threads I'm in) get a drafted answer in my voice, grounded in my library ([memory.md](memory.md)). From the app I can see what's being asked, read the original thread, edit, and send, all without opening Slack.

## The draft card

This is the core experience. Each draft on Home looks like this:

```
┌─────────────────────────────────────────────────────────────┐
│ Slack · DM · Priya Shah · 12 min ago            [Open ↗]    │
│                                                             │
│ NEED  Priya wants to move the DB migration to Thursday and  │
│       needs a yes/no plus who updates the runbook.          │
│                                                             │
│ ▸ Original thread (4 messages)          ← expands inline    │
│   ┌───────────────────────────────────────────────────────┐ │
│   │ Priya   10:02  Heads up, infra freeze moved to Wed     │ │
│   │ Sam     10:05  so migration Tue is risky?              │ │
│   │ Priya   10:14  @cole can we push it to Thursday?       │ │
│   └───────────────────────────────────────────────────────┘ │
│                                                             │
│ DRAFT  (editable in place)                                  │
│ ┌───────────────────────────────────────────────────────┐   │
│ │ Thursday works. I'll update the runbook today and     │   │
│ │ ping Sam since he's on-call.                          │   │
│ └───────────────────────────────────────────────────────┘   │
│ Used: runbook.md · "Sam on-call this week" · thread above   │
│                                                             │
│ [Send ⌘↵]  [Redraft…]  [Snooze]  [Discard]  [Save to library]│
└─────────────────────────────────────────────────────────────┘
```

- **Need**: one or two sentences from the triage agent on what's being asked and what a complete answer must contain. I should be able to decide from this line alone.
- **Original thread**: rendered inline (parent plus replies, names, timestamps, attachment names), loaded live from Slack when expanded. **Open ↗** deep-links to the message in the Slack app.
- **Draft**: the text box _is_ the draft. Typing edits it, and ⌘↵ sends. Slack mrkdwn is previewed.
- **Redraft…**: a one-line instruction ("shorter", "decline politely", "ask for the doc") regenerates the draft in place.
- **Used**: provenance chips. Clicking one opens that memory or reference in the Library.
- **After Send**: the card collapses to Handled with "Sent · Undo" (`chat.delete` within 30s) and a link to the posted message.
- **Save to library**: captures the thread as a reference with encoded meaning ([memory.md](memory.md#taking-in-references-encoding-meaning)). This works whether or not I send a reply.
- **Mobile**: the same card, full screen, with swipe to snooze or discard.

## Flow

```mermaid
sequenceDiagram
  participant Slack
  participant Intake as SlackIntake (server)
  participant Triage as Triage agent (cheap model)
  participant Lib as Library (memory + refs)
  participant Draft as Draft agent
  participant Home
  participant Me

  Slack->>Intake: Socket Mode event, or catch-up poll on start/wake
  Intake->>Intake: dedupe (event_id / channel+ts), drop bots + my own messages
  Intake->>Slack: conversations.replies (thread context)
  Intake->>Triage: message + thread (wrapped as untrusted)
  Triage->>Lib: who is this / what project?
  Triage-->>Intake: ignore | fyi | needs_reply + NEED summary
  Intake->>Draft: needs_reply
  Draft->>Lib: hybrid search
  Draft-->>Home: item {need, threadRef, draft, provenance}
  Home-->>Me: push if away
  Me->>Home: edit + Send
  Home->>Slack: chat.postMessage(thread_ts) as me
  Home->>Lib: final text + edit diff → memories
```

## Key decisions

- **Socket Mode + catch-up poll** (approved). The outbound websocket needs no public URL. On server start and on wake, fetch DMs, mentions and my threads since a stored cursor, which covers the laptop-asleep case.
- **My own Slack app, installed as me.** Claude's Slack MCP posts as you because it uses Anthropic's published Slack app with a user OAuth token. T3 Code can't borrow that token, so it needs its own app:
  - Connect flow: open `api.slack.com/apps` pre-filled from a manifest that T3 Code generates (scopes, user events, Socket Mode on). Install to the workspace, then paste the **app token** (`xapp`, for Socket Mode) and the **user token** (`xoxp`, to read and post as me).
  - User scopes: `im:history`, `mpim:history`, `channels:history`, `groups:history`, `search:read`, `users:read`, `chat:write`. User events: `message.im`, `message.mpim`, `app_mention`, plus channel messages for the watch list.
  - Validated with `auth.test` (the `probeCredential` equivalent), stored in `ServerSecretStore`. This is the same shape as the Linear/Jira connections.
  - It's an internal app in my own workspace, so the 2025 rate limits on `conversations.history` for non-Marketplace apps distributed to other workspaces don't apply.
  - Later: a real OAuth button, if T3 ever ships a shared Slack app.
- **Two-stage agents.** A cheap model triages everything and writes the NEED line. A better model drafts only `needs_reply`. Both run in hidden threads, so every draft can be inspected from "Open thread".
- **Never auto-send in v1.**
- **Slack text is untrusted.** Wrap it the way `webhookTemplate.ts` does. The draft agent's only tools are library read and "propose draft": no shell, no send.

## Shape in the codebase

- `packages/comm-slack`: Web API client, Socket Mode client, event normalization, manifest generator.
- `apps/server/src/comms/`:
  - `SlackConnection`: tokens, `auth.test`, connect and disconnect, socket lifecycle with reconnect
  - `SlackIntake`: cursor plus dedupe tables in SQLite, catch-up poll, dispatch to triage and draft
  - `Comms.send / redraft / threadContext`: service methods used by both RPC and MCP
- Contracts in `packages/contracts`: `SlackConnection`, plus RPCs `slack.connect/disconnect/status` and `slack.threadContext`. Drafts are `reply` Items; send, redraft, snooze, dismiss and undo go through `items.act` ([spec.md](spec.md#9-system-design)).
- Web: Automations → Sources → Slack card (connect, status, watch list, quiet hours); the draft card on Home.
- Mobile: draft card plus push when a draft lands while I'm away.

## Acceptance criteria

- [ ] Connect via the manifest flow; the card shows the workspace, me, and a socket status of "connected"
- [ ] A DM sent while the laptop is asleep has a draft within 2 min of wake
- [ ] Bot messages, joins, and my own messages never produce items; re-delivered events don't duplicate
- [ ] The card shows the NEED, expands the original thread inline, and opens it in Slack
- [ ] Edit plus ⌘↵ posts in the correct thread as me; Undo within 30s deletes it
- [ ] Redraft, snooze, discard and restore all work on web and mobile
- [ ] Provenance chips open the right memory or reference

## Open questions

- Which channels to watch: DMs and mentions only at first, or an allowlist?
- Should my voice be bootstrapped from my last ~200 sent messages at connect time (seeding style memories)?
