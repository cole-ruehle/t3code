# Local memory + knowledge corpus

Created: 2026-12-13
Modified: 2026-12-13

## Goal

A local memory layer that is part of the T3 Code harness, not tied to one provider. Any agent (Claude, Codex, and others) gets the same knowledge about me, my people, my projects, and how I write. It has three requirements:

- **Semantic recall** (embeddings), not just keyword search.
- **References by meaning**: docs and Slack threads are taken in as references, and their _meaning_ is encoded (what it's about, what it decided, what questions it answers). Asking "did we ever settle the retry policy?" finds the Slack thread where it was decided, even if no one used those words.
- **Organized**: collections holding _copies_ of reference data, so it stays stable even if the original moves or changes.
- **Inspectable and prunable**: I can see how much is stored and what it is, and an agent keeps it limited to what is still relevant and true.

## Today

There is no cross-thread memory in T3 Code. Each provider has its own (`CLAUDE.md`, Codex `AGENTS.md`, Claude's memory dir), and they don't share. Context dies with the thread.

## Model

```
Library
├── Collections              (my organization: "Infra runbooks", "People", "Product specs")
│   └── References           (copied-in sources: doc, file, URL, Slack thread, pasted text)
│       ├── Meaning          (distilled: gist, key points, decisions, open questions,
│       │                     questions it answers, people, projects, time span)
│       └── Chunks           (raw passages, for quoting exact text)
└── Memories                 (small learned facts, optionally filed into a collection)
```

|          | Reference                                                                                                                                                                      | Memory                                                                                                                                                 |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| What     | A **snapshot copy** of a source, plus its encoded **meaning**                                                                                                                  | One short fact                                                                                                                                         |
| Fields   | `collection`, `kind` (doc/slack_thread/url/note), `title`, `sourceUri`, `copiedAt`, `contentHash`, `bytes`, `tokens`, `meaning` (below), `people`, `projects`, `spanStart/End` | `kind` (person/project/preference/style/decision/fact), `subject`, `text`, `source`, `confidence`, `createdAt`, `lastUsedAt`, `useCount`, `verifiedAt` |
| Added by | Me (drop a file or folder, paste a URL, **Save to library** on any Slack thread or draft card) or an agent proposing one                                                       | Agents, my draft edits, me                                                                                                                             |
| Refresh  | Re-copy from `sourceUri` (a Slack thread with new replies, an edited doc); a hash change triggers re-distilling                                                                | Re-verified by pruning                                                                                                                                 |

## Taking in references: encoding meaning

Embedding raw chunks alone finds passages that _sound_ similar. It misses "where did we decide X". Every reference therefore goes through a distill step, and its meaning is embedded at several levels.

```mermaid
flowchart LR
  SRC[Doc / file / URL /<br/>Slack thread] --> CAP[Capture<br/>copy + normalize]
  CAP --> DIS[Distill agent<br/>cheap model]
  DIS --> MEAN[Meaning record]
  CAP --> CH[Chunker]
  MEAN --> EMB[Embed]
  CH --> EMB
  EMB --> LDB[(LanceDB)]
```

1. **Capture.** Copy the source and normalize it to text.
   - **Slack threads** become a transcript with speaker names, timestamps, permalink, channel, and the files mentioned.
   - **Docs** are converted to Markdown with headings preserved.
2. **Distill.** One model pass writes the **meaning record**:
   - `gist`: 1–3 sentences on what this is and why it matters
   - `keyPoints`: the main claims and facts
   - `decisions`: what was decided, by whom, when ("Retry policy: 3x with backoff, decided by Priya, 2026-11-02")
   - `openQuestions`: what was left unresolved
   - `answers`: questions this reference answers, written the way I'd ask them ("what's our retry policy?")
   - `people`, `projects`, `timeSpan`
3. **Embed** several vectors per reference, all pointing back to it:
   - `gist` → "what is this about" search
   - each `decision`, `keyPoint` and `answer` → question-shaped search. This is the main win: my query matches a question the reference already answers.
   - raw chunks → exact wording and quotes
4. **Result.** A search hit returns the **reference card**, not a loose chunk: gist, the matching decision or point, a link to the full copy, and **Open original** (the Slack permalink or source URL).

Slack threads stay live while they're active. If new replies arrive on a saved thread, it is re-captured and re-distilled, and the card shows "updated since saved". When the thread later becomes evidence in a contradiction (a newer decision overrides it), the gardener flags the older reference.

**Ways in:**

- **Save to library** on a draft card, on a Slack thread in the Slack panel, or through the MCP tool `reference_add` (so I can tell any agent "save that thread").
- Drop a file or folder into a collection on the Library page, or watch a folder.
- Optional auto-capture rule: Slack threads I took part in that reached a decision. The triage agent tags them and proposes saving them on Home. Nothing is saved silently.

## Storage

- **Vector store: LanceDB** (embedded, file-based, Node bindings). It has native hybrid search (vector plus full-text) and metadata filters by collection or kind, and it scales well past the size of a personal corpus. There's no server to run. It lives at `~/.t3/memory/`, separate from the orchestration DB.
- **Embeddings run locally by default.** A small on-device model (e.g. `nomic-embed-text` / `bge-small` via ONNX) keeps everything on the machine. An API embedder (Voyage, OpenAI) is an opt-in setting. Each vector stores the model id, so switching models triggers a background re-embed.
- **Raw copies** of references are kept as files under `~/.t3/memory/refs/<collection>/`, so they're human-readable and can be backed up.

## How agents use it

```mermaid
flowchart LR
  A[Agent turn] -->|library_search| LDB[(LanceDB<br/>hybrid search)]
  A -->|memory_write / reference_add| LDB
  P[Prompt assembly<br/>drafts + unattended runs] -->|top-k by event| A
  E[Draft sent with edits] -->|style + fact extraction| LDB
  G[Gardener agent<br/>scheduled] -->|stats, stale, contradictions| LDB
  G -->|prune / merge proposals| H[Home: Needs you]
  U[Me: Library page] -->|browse, organize, delete| LDB
```

- **MCP toolkit:** `library_search` (hybrid over memories plus reference meanings and chunks; filter by collection, kind, person, project, date; returns reference cards), `memory_write`, `memory_forget`, `reference_add` (file, URL, or Slack permalink), `reference_read` (full copy), `library_stats`. It's registered like the issues toolkit, so it works with every provider.
- **Automatic injection** only for drafts and unattended runs: top-k memories plus reference chunks for the event's people and topic, with provenance kept for the draft card.
- **Learning from edits:** when I edit a draft before sending, the diff is distilled into style and fact memories.

## Visibility + pruning

**Library page** (linked from Home):

- Totals and a per-collection breakdown: references, chunks, memories, bytes, tokens, embedding model.
- Health: never-used items, not used in 90 days, stale sources (hash drift), low confidence, likely duplicates, contradictions.
- Browse and search, move between collections, edit, delete (permanent), "show me where this was used".

**Gardener**, a scheduled task on the unattended foundation:

1. Pulls `library_stats` plus its candidates: unused, stale, low confidence, near-duplicate clusters (vector similarity), and pairs that contradict each other.
2. Checks each one against newer memories, refreshed sources, and recent threads.
3. Merges duplicates and updates `verifiedAt` on its own (with undo). Deletions and contradiction resolutions become `decision` Items on Home ("Remove 6 stale memories about the old on-call rotation?").
4. Writes a short report: what it kept, merged and removed, and the size before and after.

## Trust and control

- Every memory and chunk records where it came from. Low-confidence items rank last.
- Nothing leaves the machine unless I opt into an API embedder. Remote clients read through the server.
- Secrets never go into the library. The write path rejects token-shaped strings.

## Acceptance criteria

- [ ] Searching "who owns the migration?" finds the right person even without a keyword match
- [ ] Saving a Slack thread from a draft card produces a reference with gist, decisions and answers, visible on the Library page
- [ ] "What did we decide about retries?" returns that thread's reference card with the decision line and a working Slack permalink
- [ ] New replies on a saved thread cause it to be re-distilled; the card shows "updated since saved"
- [ ] Dropping a folder into a collection copies, chunks and embeds it; the Library page shows the new size
- [ ] Editing a draft before sending produces a visible style or fact memory with its source
- [ ] The gardener produces a prune proposal on Home, and approving it shrinks the library
- [ ] Claude and Codex threads get the same results through MCP

## Open questions

- Which local embedding model: speed vs quality on Apple Silicon? This needs a quick benchmark on my real corpus.
- Should memory be per environment, or follow me across environments? Proposal: per environment, with export/import.
