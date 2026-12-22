import * as NodeUtil from "node:util";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { CodexSettings, ProviderInstanceId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { buildDraftPrompt, parseDraftReply } from "../../apps/server/src/comms/prompts/draft.ts";
import { buildTriagePrompt, parseTriageReply } from "../../apps/server/src/comms/prompts/triage.ts";
import * as ServerConfig from "../../apps/server/src/config.ts";
import { makeCodexTextGeneration } from "../../apps/server/src/textGeneration/CodexTextGeneration.ts";
import { cases, projects } from "./cases.ts";
import { grade } from "./grade.ts";

const { values } = NodeUtil.parseArgs({
  options: {
    out: { type: "string" },
    model: { type: "string" },
    case: { type: "string", multiple: true },
    samples: { type: "string", default: "3" },
  },
});
const { out, model } = values;
const samples = Number(values.samples);
const selected = cases.filter((entry) => !values.case || values.case.includes(entry.id));
if (!out || !model || selected.length === 0 || !Number.isSafeInteger(samples) || samples < 1) {
  throw new Error("Use --out <directory> --model <codex model> [--case <id>] [--samples <count>].");
}
const decodeSettings = Schema.decodeEffect(CodexSettings);
const encodeRows = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

await Effect.runPromise(
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-slack-drafts-eval-" });
    const service = yield* makeCodexTextGeneration(yield* decodeSettings({}));
    const modelSelection = { instanceId: ProviderInstanceId.make("codex"), model };
    // The server's own channel: one prompt in, one text reply out, no tools.
    const ask = (prompt: string) =>
      service.generateTranscriptionPostProcessing({ cwd, prompt, modelSelection }).pipe(
        Effect.map((generated) => generated.transcription),
        Effect.result,
      );
    const results = [];
    for (const entry of selected) {
      let failures = 0;
      for (let sample = 1; sample <= samples; sample++) {
        const frameId = `eval${sample}`;
        const triageReply = yield* ask(
          buildTriagePrompt({ conversation: entry.conversation, projects, rules: [], frameId }),
        );
        const triage = Result.isSuccess(triageReply) ? parseTriageReply(triageReply.success) : null;
        const draftReply =
          triage?.decision === "needs_reply"
            ? yield* ask(
                buildDraftPrompt({
                  conversation: entry.conversation,
                  need: triage.need,
                  previous: null,
                  instruction: null,
                  frameId,
                }),
              )
            : null;
        const draft =
          draftReply !== null && Result.isSuccess(draftReply)
            ? parseDraftReply(draftReply.success)
            : null;
        const graded = grade(entry, triage, draft);
        if (!graded.pass) failures += 1;
        results.push({ id: entry.id, sample, triage, draft, ...graded });
        yield* Effect.log(`${entry.id} sample ${sample}: ${graded.pass ? "pass" : graded.reason}`);
      }
      // A case fails when half or more of its samples fail.
      yield* Effect.log(`${entry.id}: ${failures * 2 >= samples ? "FAIL" : "pass"}`);
    }
    yield* fs.makeDirectory(out, { recursive: true });
    yield* fs.writeFileString(path.join(out, "results.json"), yield* encodeRows(results));
  }).pipe(
    Effect.provide(
      ServerConfig.layerTest(process.cwd(), { prefix: "t3-slack-drafts-eval-state-" }).pipe(
        Layer.provideMerge(
          Layer.mergeAll(NodeServices.layer, NodeCrypto.layer, FetchHttpClient.layer),
        ),
      ),
    ),
    Effect.scoped,
  ),
);
