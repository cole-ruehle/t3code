import {
  DEFAULT_MODEL_BY_PROVIDER,
  DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER,
  isProviderAvailable,
  type Item,
  type ItemError,
  ItemThreadError,
  type ModelSelection,
  type ProjectId,
  ProviderDriverKind,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";

import * as ItemTaskLauncher from "../items/ItemTaskLauncher.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import type { IntakeConversation } from "./prompts/conversation.ts";
import { buildDraftPrompt, parseDraftReply } from "./prompts/draft.ts";
import {
  buildTriagePrompt,
  parseTriageReply,
  type TriageProject,
  type TriageResult,
} from "./prompts/triage.ts";
import { stubDraft, stubTriage } from "./stubDrafter.ts";

type Generate = (
  tier: "cheap" | "better",
  prompt: string,
) => Effect.Effect<{ readonly model: string; readonly reply: string }, ItemThreadError>;

/** A step's result, and what the model was asked and answered, for the Item's timeline. */
export interface IntakeStep<A> {
  readonly result: A;
  readonly transcript: string;
}

export interface TriageInput {
  readonly conversation: IntakeConversation;
  readonly projects: ReadonlyArray<TriageProject>;
  /** My enabled rules for this message's source, in order. */
  readonly rules: ReadonlyArray<string>;
  /** The sample workspace triages and drafts from fixtures, without a model. */
  readonly sample: boolean;
}

export interface DraftInput {
  readonly conversation: IntakeConversation;
  readonly need: string | null;
  readonly previous: string | null;
  readonly instruction: string | null;
  /** Memories and reference cards from my library, one line each. */
  readonly notes: ReadonlyArray<string>;
  readonly sample: boolean;
}

/** The models and agents intake hands work to: triage, drafting, and tasks in a project. */
export class IntakeAgents extends Context.Service<
  IntakeAgents,
  {
    readonly projects: Effect.Effect<ReadonlyArray<TriageProject>>;
    /** My project whose repository is this GitHub one, matched case-insensitively. */
    readonly projectForGitHubRepository: (
      owner: string,
      name: string,
    ) => Effect.Effect<ProjectId | null>;
    readonly launchTask: (input: ItemTaskLauncher.ItemTaskInput) => Effect.Effect<Item, ItemError>;
    /** One prompt in, one text reply out, no tools: on the cheapest model or a better one. */
    readonly generate: Generate;
    readonly triage: (
      input: TriageInput,
    ) => Effect.Effect<IntakeStep<TriageResult>, ItemThreadError>;
    readonly draft: (input: DraftInput) => Effect.Effect<IntakeStep<string>, ItemThreadError>;
  }
>()("t3/comms/IntakeAgents") {}

const CLAUDE = ProviderDriverKind.make("claudeAgent");
const TRANSCRIPT_LIMIT = 20_000;
const SAMPLE_MODEL = "sample fixtures (no model call)";

const transcriptOf = (model: string, prompt: string, reply: string) => {
  const text = `Model: ${model}\n\n${prompt}\n\n--- Reply ---\n${reply}`;
  return text.length > TRANSCRIPT_LIMIT ? `${text.slice(0, TRANSCRIPT_LIMIT - 1)}…` : text;
};

const failed = (detail: string) => (cause: unknown) =>
  new ItemThreadError({
    detail: cause instanceof Error && cause.message ? `${detail}: ${cause.message}` : detail,
  });

const noModel: Generate = () =>
  Effect.fail(new ItemThreadError({ detail: "Only the sample workspace drafts without a model." }));

const noProject: IntakeAgents["Service"]["projectForGitHubRepository"] = () => Effect.succeed(null);

const noTasks: IntakeAgents["Service"]["launchTask"] = () =>
  Effect.fail(new ItemThreadError({ detail: "The sample workspace starts no tasks." }));

/**
 * Triage and drafting are one-shot text generation: the model sees the conversation as untrusted
 * text and has no tools, so nothing in a message can make it act.
 */
const makeSteps = Effect.fn("IntakeAgents.makeSteps")(function* (generate: Generate) {
  const random = yield* SecureRandom.SecureRandom;
  const frameId = random.uuidV4().pipe(
    Effect.map((id) => id.slice(0, 8)),
    Effect.orDie,
  );

  const triage = Effect.fn("IntakeAgents.triage")(function* (input: TriageInput) {
    const prompt = buildTriagePrompt({ ...input, frameId: yield* frameId });
    if (input.sample) {
      const result = stubTriage(input.conversation);
      const reply = `decision: ${result.decision}\nneed: ${result.need ?? "-"}\npr: ${result.pr ?? "-"}\nreason: ${result.reason}`;
      return { result, transcript: transcriptOf(SAMPLE_MODEL, prompt, reply) };
    }
    const { model, reply } = yield* generate("cheap", prompt);
    const result = parseTriageReply(reply);
    if (result === null) {
      return yield* new ItemThreadError({
        detail: `Triage gave no decision: ${reply.slice(0, 200)}`,
      });
    }
    return { result, transcript: transcriptOf(model, prompt, reply) };
  });

  const draft = Effect.fn("IntakeAgents.draft")(function* (input: DraftInput) {
    const prompt = buildDraftPrompt({ ...input, frameId: yield* frameId });
    if (input.sample) {
      const result = stubDraft(input.conversation, input.instruction);
      return { result, transcript: transcriptOf(SAMPLE_MODEL, prompt, result) };
    }
    const { model, reply } = yield* generate("better", prompt);
    const result = parseDraftReply(reply);
    if (result === null) {
      return yield* new ItemThreadError({ detail: "The draft came back empty." });
    }
    return { result, transcript: transcriptOf(model, prompt, reply) };
  });

  return { triage, draft };
});

const make = Effect.gen(function* () {
  const textGeneration = yield* TextGeneration.TextGeneration;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const fileSystem = yield* FileSystem.FileSystem;
  const projects = yield* ProjectService.ProjectService;
  const tasks = yield* ItemTaskLauncher.ItemTaskLauncher;

  // Triage on the cheapest Claude model and drafts on a better one; otherwise the text model.
  const models = Effect.gen(function* () {
    const settings = yield* serverSettings.getSettings;
    const claude = (yield* providers.getProviders).find(
      (provider) => provider.driver === CLAUDE && provider.enabled && isProviderAvailable(provider),
    );
    if (claude === undefined) {
      return {
        cheap: settings.textGenerationModelSelection,
        better: settings.textGenerationModelSelection,
      };
    }
    const slugs = claude.models.map((model) => model.slug);
    const cheapest = DEFAULT_TEXT_GENERATION_MODEL_BY_PROVIDER[CLAUDE] ?? "";
    const at = (model: string): ModelSelection => ({ instanceId: claude.instanceId, model });
    return {
      cheap: at(
        slugs.includes(cheapest)
          ? cheapest
          : (slugs.find((slug) => slug.includes("haiku")) ?? cheapest),
      ),
      better: at(
        slugs.find((slug) => slug.includes("sonnet")) ??
          DEFAULT_MODEL_BY_PROVIDER[CLAUDE] ??
          cheapest,
      ),
    };
  }).pipe(Effect.mapError(failed("Could not read the model settings")));

  const generate: Generate = Effect.fn("IntakeAgents.generate")(
    function* (tier, prompt) {
      const modelSelection = (yield* models)[tier];
      // Providers run in a working directory; this must not read a checkout.
      const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "t3-item-intake-" });
      // The one prompt-in, text-out operation every text generation provider implements.
      const generated = yield* textGeneration.generateTranscriptionPostProcessing({
        cwd,
        prompt,
        modelSelection,
      });
      return { model: modelSelection.model, reply: generated.transcription };
    },
    Effect.scoped,
    Effect.mapError(failed("The model did not answer")),
  );

  return IntakeAgents.of({
    ...(yield* makeSteps(generate)),
    generate,
    launchTask: tasks.launch,
    projectForGitHubRepository: Effect.fn("IntakeAgents.projectForGitHubRepository")(
      function* (owner, name) {
        // Unlike the snapshot, a page resolves identities that are not cached yet.
        const { projects: page } = yield* projects.listPage({
          cursor: 0,
          limit: Number.MAX_SAFE_INTEGER,
        });
        const same = (a: string | undefined, b: string) => a?.toLowerCase() === b.toLowerCase();
        return (
          page.find(
            ({ repositoryIdentity: identity }) =>
              identity?.provider === "github" &&
              same(identity.owner, owner) &&
              same(identity.name, name),
          )?.id ?? null
        );
      },
      Effect.orElseSucceed(() => null),
    ),
    projects: projects.snapshot.pipe(
      Effect.map((snapshot) =>
        snapshot.projects
          .filter((project) => project.deletedAt === null)
          .map((project) => ({ id: project.id, title: project.title })),
      ),
      Effect.orElseSucceed(() => []),
    ),
  });
});

export const layer = Layer.effect(IntakeAgents, make);

/** Fixtures only: no model, no projects, no agents. For the sample workspace's tests. */
export const layerSample = Layer.effect(
  IntakeAgents,
  Effect.gen(function* () {
    return IntakeAgents.of({
      ...(yield* makeSteps(noModel)),
      generate: noModel,
      projects: Effect.succeed([]),
      projectForGitHubRepository: noProject,
      launchTask: noTasks,
    });
  }),
);
