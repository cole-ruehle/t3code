# Fork architecture

Created: 2026-12-13
Modified: 2026-12-13

The current architecture of my fork. It shows only what the fork adds, and how that plugs into upstream T3 Code. Update it when each slice merges. For the target design, see [spec.md](spec.md); for the build plan, see [slices/](slices/README.md).

**Status:** planned. No slices merged yet.

```mermaid
flowchart LR
  subgraph Clients
    WEB[Web / Desktop<br/>Home · Item tab · Automations · Library]
    MOB[Mobile<br/>Needs you · Item screen]
  end
  subgraph Server
    RPC[ws.ts RPC + McpHttpServer]
    IS[ItemService]
    ITR[ItemThreadReactor]
    PP[PermissionPolicy]
    PRS[PresenceService]
    II[ItemIntake<br/>triage + draft]
    SL[SlackConnection / Intake]
    EM[EmailConnection / Intake]
    LIB[LibraryService]
    subgraph Upstream
      ORCH[Orchestrator]
      TLS[ThreadLaunchService]
      RRS[RuntimeRequestService]
      STS[ScheduledTaskService]
      KA[KeepAwake]
      HPM[HostPowerMonitor]
      REL[AgentAwarenessRelay]
    end
  end
  HDB[(handled.sqlite)]
  LDB[(LanceDB)]
  UDB[(statev2.sqlite)]

  WEB & MOB <--> RPC
  RPC --> IS & LIB & PRS & SL & EM
  IS --> HDB
  IS --> TLS --> ORCH
  ORCH -->|domain events| ITR --> IS
  ORCH -->|runtime requests| PP --> RRS
  HPM --> PRS --> KA
  PRS --> PP
  IS -->|needs you while away| REL
  STS --> IS
  SL & EM --> II --> IS
  II <--> LIB --> LDB
  ORCH --> UDB
```

## Storage

| Store                          | Holds                                                                                   | Why separate                                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| `statev2.sqlite`               | Upstream orchestration (unchanged)                                                      | Upstream-owned migrations                                                                          |
| `handled.sqlite`               | Items, permission rules and denials, source cursors and event log, invites, collections | Its own migration list, so it never collides with upstream numbers ([00](slices/00-fork-setup.md)) |
| `library/` (LanceDB + `refs/`) | Vectors, memories, reference copies                                                     | Embedded vector store, readable copies                                                             |
