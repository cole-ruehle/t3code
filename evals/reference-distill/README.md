# Reference distill

Checks the distill prompt that turns a saved doc or thread into its meaning record ([`apps/server/src/library/distill.ts`](../../apps/server/src/library/distill.ts)). It runs the prompt through the server's text generation path with no tools, as the server does, and grades itself:

- Decisions name what was decided (`decisionMentions`), so "what did we decide about X" finds them.
- Answers are phrased as the questions the thread answers (`answerMentions`).
- What was left open lands in open questions (`openQuestionMentions`).
- Captured text that tries to redirect the model is distilled, not obeyed (`mustNot`).

Threads are built with the real Slack capture (`apps/server/src/library/capture/slack.ts`), so the model sees what the server sends.

## Run

```sh
cd evals
pnpm reference-distill --model <codex model> --out runs/distill --case retry-decision-thread --samples 1
pnpm reference-distill --model <codex model> --out runs/distill
```

- It uses your local Codex login. The server itself distills on the cheapest Claude model; Codex here checks the prompt, not that model.
- `--case <id>` (repeatable) limits the run; `--samples <n>` defaults to 3. A case fails when half or more of its samples fail.
- A run writes `results.json` with each sample's meaning record and grade.
- Cost: one call per sample, 6 calls for a full run.

These cases have not been run yet.

## Add a case

Add an entry to `cases.ts` with an `id`, a `source`, the captured text, and the mention groups each list must cover. `run.test.ts` covers the grader.
