# 12 · library-core

Created: 2026-12-13
Modified: 2026-12-13

The Library's storage and recall: LanceDB, local embeddings, memories, and MCP tools that every provider can use. No references and no page yet.

## Design decisions

See [memory.md](../memory.md).

- **LanceDB** (`@lancedb/lancedb`, embedded, with Node bindings). It lives in `<stateDir>/library/`, which in dev is `~/.t3/dev/library`, and is separate from both SQLite files.
- **Local embeddings through `onnxruntime-node`**, which the server already depends on (for speech cleanup).
  - Model: `bge-small-en-v1.5` (384-dimension), downloaded on first use into the state dir.
  - Each vector records its model id. Changing the model triggers a background re-embed.
  - Pick the model after a quick benchmark on my corpus (open question 5).
- **Hybrid search:** vectors plus LanceDB full-text, with metadata filters (kind, collection, person, project, date).
- **Native builds:** `pnpm-workspace.yaml` currently has `allowBuilds: onnxruntime-node: false`. Check whether the embedder needs it on, and whether LanceDB's prebuilt binaries cover macOS arm64 and the desktop packaging (asar unpack).
- **Secret guard:** the write path rejects anything token-shaped (`xox[a-z]-`, `ghp_`, `sk-`, PEM blocks).

## Technical requirements

- `LibraryService`:
  - `writeMemory`
  - `forget`
  - `search(query, filters, k)`, returning cards with provenance
  - `stats`
- MCP toolkit `library`: `library_search`, `memory_write`, `memory_forget`, `library_stats`.
- An embedding worker that runs off the request path. It's batched and runs at low priority.
- Contracts: `LibraryMemory`, `LibrarySearchResult`, `LibraryStats`, RPCs `library.search` and `library.stats`.

## Files

| Change | Path                                                                                                       |
| ------ | ---------------------------------------------------------------------------------------------------------- |
| modify | `apps/server/package.json` (`@lancedb/lancedb`), `pnpm-workspace.yaml` (catalog + `allowBuilds` if needed) |
| add    | `apps/server/src/library/{LibraryService.ts,LibraryStore.ts,Embedder.ts,secretGuard.ts}` + tests           |
| add    | `apps/server/src/mcp/toolkits/library/{tools.ts,handlers.ts}`; modify `McpHttpServer.ts`                   |
| add    | `packages/contracts/src/library.ts`; modify `rpc.ts`, `clientRpcPermissions.ts`                            |
| modify | `apps/server/src/server.ts`, `apps/server/src/ws.ts`                                                       |
| modify | `apps/desktop` packaging config (unpack native modules) if needed                                          |
| add    | `evals/` case: agents call `library_search` before asking me about people or projects                      |

```mermaid
flowchart LR
  A[Agent any provider] -->|MCP library_*| LS[LibraryService]
  W[Web] -->|library.search / stats| LS
  LS --> SG[secretGuard]
  LS --> EM[Embedder<br/>onnxruntime · bge-small]
  LS --> LDB[(LanceDB<br/>stateDir/library)]
```

## Acceptance criteria

- [ ] `memory_write` "Priya owns the DB migration" lets `library_search` "who's responsible for the migration?" find it
- [ ] Claude and Codex threads get the same results over MCP
- [ ] Writing a Slack token is rejected
- [ ] `vp run dev:desktop` and a packaged desktop build both load the native modules
- [ ] Search answers in under 100 ms on 10k memories (M-series Mac)
