# 08 · slack-connect

Created: 2026-12-13
Modified: 2026-12-13

Connect my own Slack app (generated from a manifest) to T3 Code. Socket Mode events and a catch-up poll arrive, are deduplicated, and are logged in Automations → Sources. No drafts yet.

## Design decisions

See [slack-drafts.md](../slack-drafts.md).

- **Own app, from a manifest:** an `xapp` app token for Socket Mode and an `xoxp` user token to read and post as me. They're validated with `auth.test` and stored in `ServerSecretStore`. This is the same shape as `IssueTrackerConnections` with `probeCredential`.
- **Socket Mode needs no public URL,** so it works with local, Tailscale and T3 Connect.
- **Catch-up:** on start, on `HostPowerMonitor` resume, and after a reconnect, fetch DMs, mentions and watched-channel messages since the cursor.
- **Filtering at intake:** bots, joins and edits are dropped, and so are my own messages, except as a signal that I already replied. Each drop is logged with its reason.
- **`packages/comm-slack`** holds the pure client code: the Web API, the Socket Mode socket, event normalization and the manifest generator. It has no Effect service state, and copies the `packages/tailscale` layout.

## Technical requirements

- Contracts: `SlackConnectionStatus`, RPCs `slack.connect`, `slack.disconnect`, `slack.status` (stream), `slack.manifest` and `slack.events` (recent log).
- Tables: `slack_cursor`, `slack_seen (event_id / channel+ts)`, `source_events` (a log shared with email: source, ref, decision, reason, at).
- `SlackConnection` service: socket lifecycle with backoff reconnect, and an `ack` within 3 s.
- Automations → Sources tab with a Slack card: a Connect wizard (copy manifest → open api.slack.com → paste tokens), status, the watch list, and the recent events log.
- Watch scope for v1: DMs, group DMs, @mentions and threads I'm in. A channel allowlist is a setting.

## Files

| Change | Path                                                                                                                                     |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| add    | `packages/comm-slack/{package.json,tsconfig.json,src/index.ts,src/webApi.ts,src/socketMode.ts,src/normalize.ts,src/manifest.ts}` + tests |
| modify | `apps/server/package.json` (`@t3tools/comm-slack: workspace:*`)                                                                          |
| add    | `packages/contracts/src/slack.ts`; modify `rpc.ts`, `clientRpcPermissions.ts`                                                            |
| add    | `apps/server/src/handled/migrations/004_Sources.ts`                                                                                      |
| add    | `apps/server/src/comms/slack/{SlackConnection.ts,SlackIntake.ts}`, `apps/server/src/comms/SourceEventLog.ts`                             |
| modify | `apps/server/src/server.ts`, `apps/server/src/ws.ts`                                                                                     |
| add    | `apps/web/src/components/automations/{SourcesTab.tsx,SlackSourceCard.tsx,SlackConnectWizard.tsx,SourceEventLog.tsx}`                     |
| add    | `packages/client-runtime/src/state/slack.ts`                                                                                             |
| modify | `apps/web/src/i18n/translations/*.json`                                                                                                  |

```mermaid
sequenceDiagram
  participant Me
  participant W as Automations → Slack
  participant SC as SlackConnection
  participant SS as ServerSecretStore
  participant Slack
  participant SI as SlackIntake
  Me->>W: copy manifest, create app, paste xapp + xoxp
  W->>SC: slack.connect
  SC->>Slack: auth.test
  SC->>SS: store tokens
  SC->>Slack: apps.connections.open → WebSocket
  Slack-->>SC: events
  SC->>SI: normalized event (ack)
  SI->>SI: dedupe + filter → source_events
  Note over SI,Slack: on start / resume: catch-up since cursor
```

## Acceptance criteria

- [ ] The Connect wizard works end to end on a free test workspace; the card shows the workspace, me, and "connected"
- [ ] A DM appears in the events log within seconds; bot and own messages show as dropped, with the reason
- [ ] Killing the network reconnects with backoff; a DM sent while the Mac is asleep appears after wake through catch-up
- [ ] Re-delivered events never duplicate
- [ ] Disconnect removes the tokens and stops the socket; reconnecting works
