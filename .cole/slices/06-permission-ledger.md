# 06 · permission-ledger

Created: 2026-12-13
Modified: 2026-12-13

Permission rules (Allow / Ask every time / Deny / no rule) shared by all providers. Mode-aware tool filtering. Auto-deny on timeout while Away. A Permission review Item on return that re-runs blocked steps.

## Design decisions

- **Signatures** are normalized from `OrchestrationV2RuntimeRequest` by a pure function: `Bash(git push:*)`, `Edit(outside worktree)`, `WebFetch(domain:*.stripe.com)`, `mcp:<server>.<tool>`. One normalizer is shared by every provider. Rule lookup matches the project rule first, then the global rule.
- **Decision table** (spec §7):

  | Rule           | Here         | Away / autonomous                                      |
  | -------------- | ------------ | ------------------------------------------------------ |
  | Allow          | auto-approve | auto-approve                                           |
  | Deny           | auto-deny    | auto-deny                                              |
  | Ask every time | prompt       | **hidden from the agent**                              |
  | No rule        | prompt       | `decision` Item → auto-deny after the timeout (15 min) |

- **Where it hooks in:** `PermissionPolicy.evaluate(request, mode)` runs where runtime requests are ingested (`ProviderEventIngestor`). Allow and deny respond through `RuntimeRequestServiceV2.respond`, the same path as a click, so adapters don't change for this part.
- **"Hidden from the agent", per provider:**
  - **Claude:** merge Ask-every-time rules into `disallowedTools` when the session starts in Away or autonomous mode (`ClaudeAdapterV2` around L1392–1398).
  - **MCP tools:** filter in `mcpGatewayPolicy.ts`.
  - **Codex and ACP:** these can't filter by tool. Add the rules to the preamble (slice 07) and deny any match instantly in `evaluate`.

  A mode change mid-run applies at the next turn. That's documented, and no session restart is forced.

- **The auto-deny timeout** uses the `Scheduler`. The deny message tells the agent to continue another way, or to state in its outcome what it needs.
- **Permission review:**
  - One open `permission_review` Item collects auto-denies on signatures that have _no rule_. It's deduplicated by signature, with counts, the tasks that hit it, and an example.
  - Saving the rules writes them to the ledger. "Re-run blocked steps" sends each affected thread a follow-up turn: "<signature> is now allowed; continue."

## Technical requirements

- Table `permission_rules (scope, projectId?, signature, value, updatedAt)` and table `permission_denials (signature, threadId, itemId, example, at)`.
- `items.act` gains `alwaysAllow`, `setPermissionRules` and `rerunBlocked`.
- Automations → Rules → Permissions: an editable table. The Automations page shell is added here, as a utility page with only the Rules tab for now.
- Unit tests: the normalizer (a table of real requests from Claude, Codex and ACP) and the decision table.

## Files

| Change | Path                                                                                                                                 |
| ------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| add    | `packages/contracts/src/permissions.ts`; modify `items.ts`, `rpc.ts`, `clientRpcPermissions.ts`, `settings.ts` (`autoDenyMinutes`)   |
| add    | `apps/server/src/handled/migrations/003_Permissions.ts`                                                                              |
| add    | `apps/server/src/permissions/{PermissionPolicy.ts,signature.ts,PermissionReview.ts}` + tests                                         |
| modify | `apps/server/src/orchestration-v2/ProviderEventIngestor.ts` (call `evaluate`)                                                        |
| modify | `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` (merge `disallowedTools`)                                             |
| modify | `apps/server/src/mcp/mcpGatewayPolicy.ts` (hide Ask-every-time MCP tools while Away)                                                 |
| add    | `apps/web/src/routes/_chat.automations.tsx`, `apps/web/src/components/automations/{AutomationsPage.tsx,PermissionRulesTable.tsx}`    |
| add    | `apps/web/src/components/item/ItemPermissionReviewBody.tsx`                                                                          |
| modify | `apps/web/src/components/sidebar/SidebarChrome.tsx` (Automations icon), keybindings/palette files from slice 02 (`automations.open`) |
| modify | `apps/web/src/i18n/translations/*.json`                                                                                              |

```mermaid
flowchart TD
  RQ[runtime request] --> N[signature normalize]
  N --> E{PermissionPolicy.evaluate<br/>rule × mode}
  E -->|allow| OK[respond approve]
  E -->|deny| NO[respond deny]
  E -->|ask, here| P[prompt as today]
  E -->|no rule, here| P
  E -->|no rule, away| DI[decision Item + push]
  DI -->|timeout| AD[auto-deny + log denial]
  AD --> PR[Permission review Item]
  PR -->|save rules| L[(permission_rules)]
  PR -->|re-run| T[follow-up turns]
```

## Acceptance criteria

- [ ] While Away, a Claude task never sees an Ask-every-time tool (it's missing from the session's tool list)
- [ ] While Away, a Codex command matching an Ask-every-time rule is denied instantly with the explanation
- [ ] A no-rule request while Away auto-denies after the timeout, and the task keeps going
- [ ] On return, one Permission review lists each new signature once, with counts; signatures that already had rules aren't listed
- [ ] Saving Allow and pressing Re-run continues the blocked tasks, and the step succeeds
- [ ] "Always allow" on a decision writes a rule that's visible and editable in Automations → Rules
