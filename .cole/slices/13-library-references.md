# 13 · library-references

Created: 2026-12-13
Modified: 2026-12-14

Docs, Slack threads and email threads go in as **references**: copied in, with their meaning encoded and embedded at several levels. Drafts and unattended runs are grounded in them, and each draft shows "Used" chips.

## Design decisions

See [memory.md](../memory.md#taking-in-references-encoding-meaning).

- **Capture → distill → embed:**
  - Capture copies the source to `library/refs/<collection>/` as normalized text.
  - The distill pass (cheap model, through `TextGeneration`) writes the meaning record: gist, keyPoints, decisions, openQuestions, answers, people, projects, timeSpan.
  - Embedding produces vectors for the gist, each decision, keyPoint and answer, and the raw chunks. All of them point back to the reference.
- **Search returns reference cards,** not loose chunks: the gist, the matching line, and Open original.
- **Refresh:** a content-hash change re-distills. A saved Slack thread with new replies shows "updated since saved".
- **Ways in:**
  - Save to library (Item panel, any Slack or email context)
  - MCP `reference_add` (file, URL, Slack permalink, Gmail thread)
  - dropping files onto a collection (slice 14)
- **Grounding:**
  - `ItemIntake`'s draft stage injects the top-k memories and reference cards for the event's people and topic.
  - Their ids are stored as `draft.provenance`, which the panel shows as chips.
  - Edits I make before sending are distilled into style and fact memories.

## Technical requirements

- `ReferenceService`: `add`, `refresh`, `read` and `remove`. A `collections` table lives in `handled.sqlite`; vectors live in LanceDB.
- Capture adapters: file (md, txt, pdf as text), URL (fetched once, readable text), Slack thread (transcript with names, times, permalink), and email thread.
- MCP `reference_add` and `reference_read`. `library_search` gains a `kind: reference` filter.
- `items.act` gains `saveToLibrary`. `ItemDraftEditor` gets provenance chips.
- The distill prompt gets an eval: decisions and answers are extracted from a real thread.

## Files

| Change | Path                                                                                                                                                  |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| add    | `apps/server/src/library/{ReferenceService.ts,ReferenceIndex.ts,distill.ts,capture/{source,file,url,slack,email}.ts,chunk.ts,EditLearner.ts}` + tests |
| add    | `apps/server/src/handled/migrations/009_Library.ts` (`collections`, `library_references`)                                                             |
| modify | `apps/server/src/library/LibraryService.ts` (reference cards in search)                                                                               |
| modify | `apps/server/src/comms/ItemIntake.ts` (grounding + provenance), `apps/server/src/items/ItemService.ts` (send → `EditLearner`)                         |
| modify | `apps/server/src/mcp/toolkits/library/*`, `packages/contracts/src/{library.ts,items.ts}`                                                              |
| add    | `apps/web/src/components/item/ProvenanceChips.tsx`; modify `ItemActions.tsx` (Save to library)                                                        |
| add    | `evals/reference-distill/` (decisions, answers, open questions, injection)                                                                            |

```mermaid
flowchart LR
  SRC[Doc / URL / Slack / email thread] --> CAP[capture → refs/ copy]
  CAP --> DIS[distill · cheap model]
  DIS --> MR[meaning record]
  CAP --> CH[chunks]
  MR & CH --> EMB[Embedder]
  EMB --> LDB[(LanceDB)]
  ID[ItemIntake draft] -->|top-k cards| LDB
  ID --> PV[draft.provenance → chips]
  SEND[Send with edits] --> EL[EditLearner → memories]
```

## Notes from the build

- PDFs are skipped: the repo has no text extractor. Files take `.md`, `.markdown` and `.txt`.
- Captured text is redacted (`redactSecrets`), not refused, since a whole doc or thread is saved.
- Distill and edit learning use `IntakeAgents.generate("cheap", …)`. The sample workspace and inbox use the fixture distiller; a failed model call falls back to it too, recorded in `distilledBy`.
- Reference lines live in LanceDB's `memories` table with `kind = "reference"` and the reference id as `source`; search collapses them to one card per reference.
- A saved Slack thread refreshes when SlackIntake signals a message in it (accepted or my reply); unwatched channels refresh through `reference_add` again.
- Provenance carries `detail` and `link` so chips open their card without a lookup.

## Acceptance criteria

- [ ] Save to library on a Slack Item creates a reference with a gist, decisions and answers
- [ ] "What did we decide about retries?" returns that thread's card with the decision line and a working permalink
- [ ] New replies on a saved thread re-distill it, and the card shows "updated since saved"
- [ ] A draft about the migration shows Used chips that open the right reference or memory
- [ ] Editing a draft before sending creates a visible style or fact memory with its source
