# Spec: T3 Code, handled for me

Created: 2026-12-13
Modified: 2026-12-13

The master design for my fork. Detailed specs sit under it:

- [slack-drafts.md](slack-drafts.md): the Slack integration and the draft card
- [email.md](email.md): the email integration (Gmail first, then Microsoft 365) and meeting invites
- [memory.md](memory.md): the Library (memory, references, embeddings, pruning)

The snapshot of what T3 Code has today is in [audit-2026-12-13.md](audit-2026-12-13.md).

---

## 1. Problem

T3 Code is organized around **threads I manage by hand**. I start each one, pick a project and worktree, watch it, answer its approvals, then pin, settle, snooze or group it in the sidebar. That works when I'm at the keyboard. It breaks down when:

- work arrives from outside (Slack, meetings) and nobody turns it into a thread;
- I'm away, so runs stall on approvals and questions, and "succeeded" only means the prompt was sent;
- I come back and have to rebuild what happened by reading threads one at a time.

## 2. Goal

**Come back to answers, not to-dos.** Work that arrives, from Slack, a schedule, or me, is tracked as a unit with a clear lifecycle. Agents do the work in threads behind the scenes. I see one page: what needs me, what got handled, what's in motion. Anything that goes out under my name waits for one tap from me.

**Non-goals (v1):** auto-sending anything, cloud execution, team or multi-user features, the Calendar API (invites come in through email first), replacing threads or the existing layout. Threads stay the right tool for hands-on work.

## 3. Core concept: Items

The redesign adds one new noun. An **Item** is a unit of my attention. Threads become how an Item gets done, not something I manage myself.

```
Source ──event──▶ Item ──spawns──▶ Thread(s)  (agent work log)
 Slack             need, status,       │
 Me (composer)     draft / outcome     ▼
 Schedule          context link     Run outcome ──▶ updates Item
 Workflow
 Agent escalation
```

| Concept     | What it is                                                                                       | Who manages it                                     |
| ----------- | ------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| **Source**  | Where work comes from: `me`, `slack`, `email`, `schedule`, `workflow`, `agent`, later `calendar` | Configured once in Automations                     |
| **Item**    | The request plus its lifecycle, need summary, context, draft or outcome, and linked threads      | The system; I act on it                            |
| **Thread**  | An agent conversation doing the work (existing concept, unchanged)                               | The system for Item threads; me for free-form work |
| **Library** | Memory plus references the agents draw on                                                        | Me plus the gardener agent                         |

### Item lifecycle

```mermaid
stateDiagram-v2
  [*] --> triaging: event arrives / I submit
  triaging --> dropped: noise (logged, restorable)
  triaging --> working: actionable
  working --> needs_you: draft ready / approval / question / failed
  needs_you --> working: I answer / approve / redraft
  needs_you --> done: I send / accept the outcome
  working --> done: finished, nothing to approve
  done --> working: reopen
  needs_you --> snoozed
  snoozed --> needs_you: time / I'm back
  needs_you --> dismissed
  dismissed --> needs_you: restore
  dropped --> needs_you: restore
```

Every state can be reversed (snooze/unsnooze, dismiss/restore, done/reopen, sent/undo for 30 s).

### Item fields

| Field                                           | Notes                                                                                                                                                                                                                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`, `createdAt`, `updatedAt`, `environmentId` |                                                                                                                                                                                                                           |
| `source`, `externalRef`                         | Slack `{teamId, channel, ts, threadTs, permalink}`; email `{account, threadId, messageId, draftId}`                                                                                                                       |
| `kind`                                          | `reply` (a draft to send), `invite` (a meeting invite to answer), `task` (autonomous work), `decision` (approval or question from a run), `permission_review` (auto-denied requests to set rules for), `failed`, `digest` |
| `status`                                        | lifecycle above, plus `snoozedUntil`                                                                                                                                                                                      |
| `title`                                         | ≤ 80 chars                                                                                                                                                                                                                |
| `need`                                          | 1–2 sentences: what is being asked, and what a complete answer must contain                                                                                                                                               |
| `outcome`                                       | 1–3 sentences when done: what happened, with links (PR, message, file)                                                                                                                                                    |
| `draft`                                         | `{text, attachments[], provenance[], revision}`, for `reply` and `invite` items                                                                                                                                           |
| `threadIds`                                     | the threads doing the work; the first is the primary                                                                                                                                                                      |
| `projectRef`, `workspace`                       | chosen by triage, or by me in the composer                                                                                                                                                                                |
| `seenAt`                                        | for "since you left"                                                                                                                                                                                                      |

The thread-group machinery already exists (beta): each Item's threads form a group, so the sidebar's Items section shows them together for free.

## 4. Fitting into the existing app

**Nothing is replaced.** The three-column shell stays exactly as it is: sidebar | main | right panel. The additions use the extension points the app already has.

| Existing extension point                                                                   | What's added there                                                                                 |
| ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `/` route (today it auto-creates a draft thread)                                           | **Home** page, with the existing composer at the top                                               |
| Sidebar top                                                                                | A **Home** row with a badge showing the needs-you count                                            |
| Sidebar thread list (Pinned / Active / Working / Settled)                                  | An **Items** section. Each Item is a group header with its threads under it (reuses thread groups) |
| Sidebar footer utility icons (Settings, PRs, Issues, Usage)                                | **Library** and **Automations** icons. Both are utility pages, like Issues                         |
| Sidebar footer                                                                             | An **Away / Here** pill (Away mode is a state, not a view)                                         |
| Right panel tabs (`RightPanelSurface`: diff, terminal, issue, pull-request, workflow-run…) | An **Item** tab (`kind: "item"`), so an Item opens _beside_ whatever is in main                    |
| Thread view header                                                                         | A one-line banner on threads that belong to an Item, with **Show item**                            |
| Composer                                                                                   | A **Thread / Autonomous** toggle. It defaults to Thread, so today's behavior is unchanged          |

Moving between Home, a thread and an Item never hides the sidebar or the other panels. You can sit in a thread with its diff open and work through Items in the right panel.

**Keyboard:** `g h` Home, plus `j`/`k` through Needs you, which opens each Item in the right panel. Everything is also in the command palette.

**Mobile:** Home becomes the first screen in the existing navigation, and an Item opens as a pushed screen.

## 5. Home

```
┌ sidebar ────────┬ main: Home ─────────────────────────────┬ right panel ────────────┐
│ T3 Code     +   │ [ composer · Thread|Item ]              │ Item | Diff | Terminal  │
│ 🔍 Search       │ Since you left · 2h 14m                 │ @ Hannah: send the deck?│
│ ⌂ Home       5  │ NEEDS YOU · 5                           │ NEED  deck before Thu + │
│ Pinned          │  @ Hannah: send the roadmap deck? Draft │       is SLA slide final│
│ Active          │  # Priya: migration to Thursday?  Draft │ ▾ Original email thread │
│ Items        7  │  @ Invite: Design review Thu 3pm Invite │ Draft (Gmail draft too) │
│  # Stripe v17 ● │  A Delete tests/legacy/?       Decision │ 📎 Q1-roadmap.pdf       │
│   └ Upgrade…    │  ⏱ Weekly digest: usage limit    Failed │ Used: chips             │
│  C Flaky auth ● │ HANDLED            │ IN MOTION          │ [Send ⌘↵] [Redraft] … │
│ Working         │  ✓ PR #209 rebased │ ● Stripe v17 tests │ Timeline                │
│ Settled         │  ✓ Saved thread    │ COMING UP          │                         │
│ ⚙ ⇄ ◎ 📊 📚 ⚡ Away│                    │ Thu 3 Design review│                         │
└─────────────────┴────────────────────────────────────────┴─────────────────────────┘
```

- **Needs you:** one row per Item, ordered by urgency: **Permission review** first (when there is one), then decisions blocking a running agent, then failures, then invites and drafts by age. Clicking a row (or pressing `j`/`k`) opens it in the right-panel Item tab.
- **Item tab:**
  - Header: source, need, and status.
  - Context: the original Slack thread or email thread, and invite details for invites.
  - The editable draft, attachments, and "Used" chips showing what the draft drew on.
  - Actions that depend on the kind of Item.
  - A timeline linking to the agent threads.
- **Actions by Item kind:**
  - Reply: Send (`⌘↵`), Redraft…, Save to library, Snooze, Dismiss, Open original.
  - Invite: Accept, Maybe, Decline, Propose new time, Draft prep notes.
  - Decision: Approve once, Always allow, Deny. Shows when it will auto-deny if I'm away.
  - Permission review: a rule picker per signature, then Save rules + re-run blocked steps.
  - Failed: Retry, Dismiss.
- **Handled** (since you left, with undo where possible), **In motion**, and **Coming up**.
- **Away / Here:**
  - Away is computed: no interaction from any client for N minutes (default 10), or the laptop is asleep. The footer pill overrides it.
  - Away turns on push notifications and the unattended policy.
  - Here still triages and drafts, but quietly.
  - Coming back from Away opens Home.

## 6. Automations page (utility page)

Tabs: **Sources** (Slack, Email, later Calendar API), **Rules**, **Schedules** (today's scheduled tasks), and **Workflows** (today's workflows).

Each source shows:

- connection status
- what it watches
- the last catch-up
- 24h counts: drafted, tasks, dropped
- a recent-events log, with "why was this dropped?" on each dropped event

## 7. Autonomous tasks, permissions, and staying awake

### Starting an autonomous task

Set the composer's toggle to **Autonomous** and the request becomes a `task` Item:

- Triage picks the project, worktree and model.
- The task runs under the unattended rules below.
- It ends as `done` with an outcome, or as `needs_you` with a precise ask.

Slack, email and schedules create the same kind of task.

### The permission ledger

T3 Code keeps its own **permission rules**, shared by every provider:

- **Scope:** global or per project.
- **Key:** a normalized request signature, such as `Bash(git push:*)`, `Bash(rm -rf:*)`, `Edit(outside worktree)`, `WebFetch(domain:*.stripe.com)`, or `mcp:slack.chat_postMessage`.
- **Value:** one of four.

| Rule               | Meaning                    |
| ------------------ | -------------------------- |
| **Allow**          | Approve without asking     |
| **Ask every time** | Needs me, live, every time |
| **Deny**           | Refuse without asking      |
| _(no rule)_        | Never decided              |

Approving or denying with "always" writes a rule. Rules are editable in Automations → Rules → Permissions.

### What an agent can use, by mode

| Request has…       | Here (at the computer) | Away, or any autonomous task                                              |
| ------------------ | ---------------------- | ------------------------------------------------------------------------- |
| Allow              | auto-approve           | auto-approve                                                              |
| Deny               | auto-deny              | auto-deny                                                                 |
| **Ask every time** | prompt me as today     | **not offered to the agent at all**                                       |
| No rule            | prompt me as today     | `decision` Item + push → **auto-deny after the timeout** (default 15 min) |

- **"Not offered"** means the agent never plans around something it can't get.
  - Where the provider supports tool-level filtering, the tool is removed from its tool list: Claude's `disallowedTools` with pattern rules, and T3's MCP gateway for MCP tools.
  - Where it can't (command-level approvals in Codex and ACP agents), the unattended preamble lists them as unavailable. Any request that matches is denied instantly, with no waiting.
- **Auto-deny feedback to the agent:** "Denied: the user is away and hasn't decided on `Bash(git push:*)`. Continue another way, or finish and state in your outcome what you need." The task keeps going instead of stalling.

### Permission review on return

When I come back, every auto-denied request with **no rule** is gathered into a single **Permission review** Item at the top of Needs you.

- Requests are deduplicated by signature.
- Each one shows how many times it was hit, which tasks hit it, and an example command or path.
- I set each one to **Allow** / **Allow in this project** / **Ask every time** / **Deny**.
- **Re-run blocked steps** then resumes the affected tasks with the new rules ("`git push` is now allowed; continue").

Requests that already had a rule don't appear, because they were handled as I had decided.

### Other unattended rules

- **Preamble:** the agent is told it's unattended, given the list of unavailable actions, and told to use `item_escalate` instead of asking.
- **Real outcomes:** `done` requires a written outcome. Stalls show up as `needs_you`, never as "succeeded". This also fixes the scheduled-task bugs from the audit.
- **Retries:** transient errors retry with backoff (3×). Usage limits auto-resume at reset.
- **Isolation:** tasks that change code always get their own worktree.

### Locked screen, sleep, and power

- **Locking the screen counts as Away immediately.** The desktop app reports the `lock-screen` and `unlock-screen` events from Electron's `powerMonitor`. Server-only installs fall back to the idle timeout.
- **Locked means it keeps running.** While Away, the server holds the existing keep-awake (`caffeinate -i` on macOS, `systemd-inhibit` on Linux) for as long as a source is connected or a task is working. The display still sleeps and the screen stays locked. Today's `KeepAwake` holds only while a run is actively executing and releases while a run waits on a person. It needs to hold whenever Away.
- **On battery:** keep running down to a configurable floor (default 20%), then allow sleep.
- **Lid closed:** a MacBook sleeps anyway (unless it's in clamshell mode with power and an external display). Leave the lid open and locked. Preventing lid sleep needs `sudo pmset`, which is out of scope.
- **Powered off:** nothing runs. On boot, Slack and email catch up from their cursors and drafts are ready about 2 minutes later. A cloud or always-on host is the only fix, and it's a non-goal for v1.

## 8. Agents as first-class users

Every action is a service method exposed as an RPC command **and** an MCP tool, so agents and scheduled tasks can do anything I can.

| MCP tool                                                   | Purpose                                                       |
| ---------------------------------------------------------- | ------------------------------------------------------------- |
| `item_create`                                              | Spin off a follow-up Item ("draft a reply to Sam too")        |
| `item_escalate`                                            | Turn "I need a human" into a `decision` Item and end the turn |
| `item_complete`                                            | Write the `outcome` and mark done                             |
| `item_list` / `item_get`                                   | Triage, digests, cleanup                                      |
| `slack_thread_read`, `email_thread_read` / `propose_draft` | Read context; _propose_ a draft (sending is always mine)      |
| `library_search`, `reference_add`, `memory_write`, …       | See [memory.md](memory.md)                                    |

## 9. System design

```mermaid
flowchart LR
  subgraph Clients
    W[Web / Desktop<br/>existing shell + Home, Items, Library, Automations]
    M[Mobile<br/>Home, Item screen]
  end
  subgraph Server
    RPC[RPC + MCP handlers]
    IS[ItemService]
    PR[Presence / Away]
    TRI[Triage + Draft agents]
    SI[SlackIntake + SlackConnection]
    EI[EmailIntake<br/>Gmail / Graph]
    STS[ScheduledTaskService / Workflows]
    LIB[LibraryService<br/>LanceDB + embedder]
    OR[Orchestrator<br/>threads, runs — existing]
    RELAY[AgentAwarenessRelay<br/>push — existing]
  end
  SLACK[(Slack)]
  MAIL[(Gmail / M365)]

  W & M <--> RPC
  RPC --> IS & LIB & PR
  SLACK <-->|Socket Mode / Web API| SI
  SI --> IS
  MAIL <-->|history poll / drafts / send| EI
  EI --> IS
  STS --> IS
  IS --> TRI --> OR
  TRI <--> LIB
  OR -->|run outcomes, approvals| IS
  IS -->|needs_you while away| RELAY
  PR --> IS
```

**New server modules** (all additive, as Effect services with `Effect.fn`):

- `apps/server/src/items/`: `ItemService` (SQLite tables plus a change stream; producers call `create/transition`), `ItemThreadReactor` (maps run outcomes, approvals and questions to Item transitions), `UnattendedPolicy`.
- `apps/server/src/presence/`: last interaction per client, the computed Away state.
- `apps/server/src/comms/` plus `packages/comm-slack/` and `packages/comm-email/`: see [slack-drafts.md](slack-drafts.md) and [email.md](email.md).
- `apps/server/src/library/`: see [memory.md](memory.md).
- `apps/server/src/mcp/toolkits/items/`: the MCP tools above.

**Contracts** (`packages/contracts`): `Item`, `ItemStatus`, `ItemKind`, `ItemSummary` (list payload: no draft body or context), RPCs `items.subscribe` (incremental), `items.get`, `items.create`, `items.act` (`send|redraft|accept|decline|tentative|approve|deny|setPermissionRules|rerunBlocked|snooze|dismiss|restore|reopen|undoSend`), `presence.ping`, `slack.*`, `email.*`, `library.*`.

**Performance** (wire budgets, `16_performance-regressions.md`):

- The list sends only summaries.
- Draft text, the Slack or email thread, and the timeline load when an Item is opened.
- The subscription is delta-based.
- No new animation loops: the "running" dot is a static indicator, not a pulse.

**Remote ready:** everything goes over the existing RPC, so T3 Connect, Tailscale and app.t3.codes work. Slack Socket Mode and email polling need no inbound URL.

## 10. Surfaces checklist

| Surface                | v1                                                                                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web / desktop          | Home at `/`, sidebar Home row and Items section, Item right-panel tab, Library and Automations utility pages, Away pill, composer Thread/Autonomous toggle |
| Mobile (`apps/mobile`) | Home screen, Item screen (send, approve, answer invites), push, Library search                                                                             |
| Mobile Nitro           | Deferred (decision: not in v1)                                                                                                                             |
| Providers              | Item threads work with any provider; triage and draft default to cheap and good Claude models; the Library over MCP is provider-agnostic                   |
| Connection modes       | local, T3 Connect, Tailscale, multi-environment (Home merges Items across connected environments client-side, like the sidebar)                            |
| i18n                   | all new copy in `apps/{web,mobile}/src/i18n`                                                                                                               |

## 11. Build phases

The phases below are cut into smaller vertical slices in [slices/](slices/README.md), and those are the branches.

```mermaid
flowchart LR
  A[1. Items + Home] --> B[2. Slack]
  A --> G[3. Email + invites]
  A --> C[4. Unattended policy]
  B --> D[5. Library]
  G --> D
  C --> D
  D --> E[6. Calendar API]
  D --> F[7. Auto-handle rules]
```

1. **`feature/items-home`:** Item model, contracts, `ItemService`, run outcome → Item, approvals → `decision` Items, Home at `/`, the sidebar Home row and Items section, the Item right-panel tab, the composer Thread/Autonomous toggle, presence/Away. Useful on day one without Slack.
2. **`feature/slack-integration`:** connection, intake, triage and draft agents, send/undo, Automations → Sources. Draft context is the thread only.
3. **`feature/email-integration`:** Gmail first (then Microsoft 365), drafts mirrored as real email drafts, attachments, invites → `invite` Items. See [email.md](email.md).
4. **`feature/unattended-policy`:** §7 in full: permission ledger, mode-aware tool filtering, timeout auto-deny, Permission review, lock = Away, keep-awake while Away, scheduled-task fixes.
5. **`feature/library`:** LanceDB, embeddings, references with encoded meaning (Slack _and_ email threads), Library page, gardener; drafts get grounded.
6. **`feature/calendar`:** later. Free/busy and prep notes from the Calendar API; invites already work through email.
7. **`feature/auto-handle`:** later; opt-in rules, always visible under Handled with undo.

## 12. Fork hygiene

- **Keep new code additive:** new directories (`items/`, `presence/`, `comms/`, `library/`, new web routes and components). Touch existing files only at seams: route registration, `_chat.index.tsx`, the sidebar (Home row, Items section, footer icons), `RIGHT_PANEL_KINDS` (+`item`), the composer toggle, `McpHttpServer` toolkit registration, and `ScheduledTaskService` producer calls.
- **Gate behind a setting** (`homeV2`, default on in my fork) so upstream merges into touched files stay small and the old landing still works.
- **Sync upstream weekly** (`git fetch upstream && git merge upstream/main`), before starting each phase branch.

## 13. Open questions

1. **Composer default:** Thread (today's behavior, proposed) or Item?
2. **Slack watch scope for v1:** DMs + @mentions only, or an allowlist of channels too?
3. **Email accounts:** personal Gmail first? Is the MIT account Microsoft 365, and will MIT allow the mail permission without admin approval?
4. **Voice bootstrap:** seed style memories from my last ~200 sent Slack messages and emails at connect time?
5. **Embedding model:** benchmark local models on my corpus (Library phase).
6. **Item scope:** merged across environments (proposal) vs per environment.
