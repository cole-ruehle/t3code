# 12 · library-core

Created: 2026-12-13
Modified: 2026-12-14

The Library's storage and recall: LanceDB, local embeddings, memories, and MCP tools that every provider can use. No references and no page yet.

## Design decisions

See [memory.md](../memory.md).

- **LanceDB** (`@lancedb/lancedb` 0.42.1 + `apache-arrow` 21.1.0, embedded, Node bindings). It lives in `<stateDir>/library/lancedb`, which in dev is `~/.t3/dev/library/lancedb`, separate from both SQLite files.
  - Installs cleanly and passes the lockfile's supply-chain policies. Overrides cut its optional `openai` and `@huggingface/transformers` (which pulled a second onnxruntime-node, onnxruntime-web and sharp) and Arrow's `arrow2csv` CLI deps.
  - Loads on macOS arm64 under Node 24 (65 ms warm, ~6 s first load). 10k × 384-d rows: vector + full-text query in ~8 ms; with the query embedding, a search is ~20 ms.
  - Required lazily, so a platform without its binary (LanceDB ships no darwin-x64 build) loses only the library. `LibraryStore` is an interface; a SQLite + brute-force cosine store could replace it without touching `LibraryService`.
- **Local embeddings through `onnxruntime-node`**, already a server dependency. It runs without its build script (`allowBuilds: false` stays): the npm package ships the binaries.
  - Model: `bge-small-en-v1.5` (384-d, MIT) from BAAI's Hugging Face repo at a pinned revision, sha256-checked, downloaded on first use into `<stateDir>/library/models/`. bge pools with `[CLS]` (not mean) and takes a query instruction; vectors are normalized.
  - A minimal BERT WordPiece tokenizer (`wordpiece.ts`) reads `vocab.txt`; it matches Hugging Face's tokenizer on the test strings tried.
  - Inference runs in a worker thread. Each row records its model id; a different model (or dimensions) re-embeds everything in the background.
- **Hybrid search:** vector + LanceDB full-text (stemmed), fused by reciprocal rank and scaled by confidence, with filters (kind, collection, person, project, since). While the model installs or fails, search falls back to keywords and says `semantic: false`.
- **Embedding off the request path:** a write stores the memory with no vector and wakes a background fiber that embeds pending memories in batches of 16.
- **Native builds:** `@lancedb/`, `apache-arrow` and their runtime deps are CLI/desktop runtime externals, like `onnxruntime-node`, so the sidecar installs their per-platform binary.
- **Secret guard:** the write path rejects Slack, GitHub, `sk-`, AWS and JWT tokens, PEM private keys, and long random-looking tokens outside links (full SHA digests pass).

## Technical requirements

- `LibraryService`:
  - `writeMemory`
  - `forget`
  - `search(query, filters, k)`, returning cards with provenance
  - `stats`
- MCP toolkit `library`: `library_search`, `memory_write`, `memory_forget`, `library_stats`.
- An embedding worker that runs off the request path. It's batched and runs at low priority.
- Contracts: `LibraryMemory`, `LibrarySearchResult`, `LibraryStats`, RPCs `library.search` and `library.stats` (reads, so no client permission entry).

## Files

| Change | Path                                                                                                                |
| ------ | ------------------------------------------------------------------------------------------------------------------- |
| modify | `apps/server/package.json`, `pnpm-workspace.yaml` (overrides), `scripts/lib/cli-external-packages.ts` + test        |
| add    | `apps/server/src/library/{LibraryService,LibraryStore,Embedder,secretGuard,wordpiece}.ts` + tests                   |
| add    | `apps/server/src/mcp/toolkits/library/{tools.ts,handlers.ts}`; modify `McpHttpServer.ts`, `agentContextBudget.json` |
| add    | `packages/contracts/src/library.ts`; modify `rpc.ts`, `index.ts`, `RpcAuthorization.ts`, `RpcInstrumentation.ts`    |
| modify | `apps/server/src/server.ts`, `apps/server/src/ws.ts`, test harness mocks                                            |
| add    | `evals/mcp-tool-use/cases/library.ndjson`; modify `evals/mcp-tool-use/{run.ts,README.md}`                           |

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
