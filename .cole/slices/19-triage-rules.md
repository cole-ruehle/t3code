# 19 · triage-rules

Created: 2026-12-22
Modified: 2026-12-22

My own rules, in plain words, steer how every Slack message and email is triaged. One new result, **Review PR**, starts a review of a GitHub PR straight away.

## Design decisions

- **Rules are trusted text; messages are not.**
  - Rules go into the triage prompt as my instructions, above the framed conversation. They take precedence over the built-in defaults.
  - The conversation stays framed as untrusted, as it is today.
  - Triage is still one model call with no tools.
- **Rules choose from a fixed menu of results:** `needs_reply`, `task`, `review_pr`, `fyi`, `drop`.
  - A rule can't invent another action. The worst a crafted message can do is push triage to another result on the menu.
  - "Only ping me for PRs" is written as two rules: "review requests → review_pr" and "everything else → fyi". FYI and drop are logged in the source activity, never put on Home.
- **`review_pr` is checked by the server before anything runs.** The model's `pr:` line must be a `https://github.com/<owner>/<repo>/pull/<n>` URL that:
  - appears verbatim in the conversation text, and
  - belongs to a repository one of my projects points at.

  If any check fails, the message falls back to `task` with status needs_you, as today.

- **A passing `review_pr` launches a thread** through `ItemTaskLauncher`:
  - It creates a task Item titled `Review: <owner>/<repo>#<n> (from <who>)`.
  - The prompt is fixed and contains only the PR URL. The Slack or email text never reaches the agent.
  - The prompt asks the agent to read the PR and the repo's review guide, and to write the review as a draft without posting it.
  - The thread runs unattended under my permission rules.
- **Rules apply to `slack`, `email` or `all`.** They can be turned off without deleting them, and their order is the order they appear in the prompt.
- **Out of scope** (later slices):
  - an agent proposing rules through MCP;
  - "test this rule on a recent message";
  - a mobile editor;
  - quiet versus notify.

## Technical requirements

- Migration `011_TriageRules`: a `triage_rules` table (`id`, `text`, `scope`, `enabled`, `position`, `created_at`, `updated_at`) in `handled.sqlite`.
- `TriageRuleService` (Effect service): `list`, `save` (create or update), `remove`, `reorder`.
- Contracts in `packages/contracts`: `TriageRule` and the RPCs `triageRules.list`, `triageRules.save` and `triageRules.remove`. Wire them through the checklist: `rpc.ts`, `clientRpcPermissions.ts`, `RpcAuthorization.ts`, `RpcInstrumentation.ts`, the client-runtime `rpc/client.ts` and `ws.ts`, and the test mocks.
- `prompts/triage.ts`:
  - Add a `review_pr` decision and a `pr:` line.
  - Add a "My rules" block listing the enabled rules for the message's source.
  - The reason line names the rule it followed.
  - `parseTriageReply` reads `pr`.
- `ItemIntake.take`:
  - Pass the rules into triage.
  - On `review_pr`, validate the URL, match a project by repository, launch the review, and log it as `accepted`/`review`.
  - If validation fails, create a needs_you task.
- The sample workspace stub triages a message with a PR link as `review_pr`.
- Web: a **Triage rules** card on Automations → Sources.
  - Lists the rules, each with a text area, a Slack / Email / All scope, an enabled switch and delete.
  - "Add rule".
  - Placeholder examples.
  - Translate the new copy.
- Tests:
  - the prompt contains enabled rules only, scoped by source;
  - the parser reads `review_pr` and `pr`;
  - the URL guard rejects a URL that isn't in the message, a non-GitHub URL, and an unknown repo;
  - intake launches a review with a fixed prompt that excludes the message text.

## Files

| Change | Path                                                                                                         |
| ------ | ------------------------------------------------------------------------------------------------------------ |
| add    | `apps/server/src/handled/migrations/011_TriageRules.ts`, `apps/server/src/comms/TriageRuleService.ts` + test |
| modify | `apps/server/src/comms/{prompts/triage.ts,IntakeAgents.ts,ItemIntake.ts,stubDrafter.ts}` + tests             |
| modify | `packages/contracts/src/*` (rules schema, RPCs), RPC wiring files, `packages/client-runtime` atoms           |
| add    | `apps/web/src/components/automations/TriageRulesCard.tsx`; modify `AutomationsPage.tsx`, translations        |

```mermaid
flowchart LR
  MSG[Slack / email message] --> TRI[triage · one call, no tools]
  RULES[(triage_rules)] -->|trusted| TRI
  TRI -->|needs_reply| DR[reply Item + draft]
  TRI -->|task| TK[task Item · needs you]
  TRI -->|fyi / drop| LOG[source activity]
  TRI -->|review_pr + URL| G{URL in message?<br/>my repo?}
  G -->|yes| RV[task Item + review thread<br/>fixed prompt, URL only]
  G -->|no| TK
```

## Acceptance criteria

- [ ] With "PR review requests → review_pr" and "everything else from Slack → fyi", a Slack DM with a PR link makes a running review Item. Other DMs only appear in activity.
- [x] The review thread's prompt has the PR URL and no message text. It doesn't post the review.
- [x] A message naming a PR of a repo I have no project for gives a needs_you task, not a launch.
- [ ] Rules can be added, edited, scoped, turned off and deleted. Changes apply to the next message.
- [x] With no rules, triage behaves as before.
