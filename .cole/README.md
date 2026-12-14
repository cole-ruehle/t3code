# .cole

Cole's working folder: ideas, designs, and plans for where I want to take T3 Code.

Created: 2026-12-13
Modified: 2026-12-13

## The idea in one line

When I come back to my laptop, the work that came in while I was gone is already handled or drafted. I review, tweak, and send. I don't start from zero.

## Two modes

- **Work mode**: what T3 Code is today. I'm at the keyboard driving agents in threads, diffs and terminals.
- **Away mode**: things happen without me. A Slack message, a meeting invite or a schedule kicks off work. Agents draft replies using my knowledge and memory. Anything risky waits for me.

The front page is where the two modes meet. It shows what needs me, what got handled, and what's still running.

## Docs

| Doc                                        | What it covers                                                                                                  |
| ------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| [spec.md](spec.md)                         | **Master spec:** Items, Home inside the existing shell, autonomous tasks and permissions, system design, phases |
| [slack-drafts.md](slack-drafts.md)         | Detail: Slack integration and the draft card                                                                    |
| [email.md](email.md)                       | Detail: email integration (Gmail, then Microsoft 365) and meeting invites                                       |
| [memory.md](memory.md)                     | Detail: Library (embeddings, references with encoded meaning, stats, pruning)                                   |
| [slices/](slices/README.md)                | **Build plan:** 16 vertical slices, each with files, diagram and acceptance criteria                            |
| [design.md](design.md)                     | Current fork architecture (updated as slices merge)                                                             |
| [local-dev.md](local-dev.md)               | Running the fork locally                                                                                        |
| [audit-2026-12-13.md](audit-2026-12-13.md) | What T3 Code already has for triggers, autonomy, and integrations                                               |

## Principles

- **Draft, don't send.** Nothing goes out under my name without one tap from me. Autonomy is for preparation, not for publishing.
- **Local first.** Memory, corpus and drafts live on my machine. Nothing is sent to a cloud store unless I opt in.
- **Every item has a way out.** Dismiss and restore, snooze and unsnooze, approve and undo where possible.
- **Show provenance.** Every draft says which messages, docs, and memories it used, so I can trust it or correct it.
- **Reuse what's there.** Webhook tasks, workflows, MCP, the relay, and push notifications already exist. Build adapters, not new engines.

## Overall flow

```mermaid
flowchart LR
  subgraph Sources
    S[Slack] --> IN
    C[Calendar] --> IN
    T[Schedules / webhooks] --> IN
  end
  IN[Event intake] --> TR[Triage agent]
  TR -->|ignore| X[Dropped, logged]
  TR -->|needs reply| D[Draft agent]
  TR -->|task| R[Unattended run]
  M[(Library: memory + refs)] <--> D
  M <--> R
  D --> H[Home: Needs you]
  R --> H2[Home: Handled / Needs you]
  H -->|approve| OUT[Send to Slack]
  OUT --> M
```
