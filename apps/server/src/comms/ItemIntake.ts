import {
  type Item,
  type ItemActor,
  type ItemError,
  type ItemExternalRef,
  type ItemId,
  type ItemSource,
  ItemThreadError,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ItemService from "../items/ItemService.ts";
import * as IntakeAgents from "./IntakeAgents.ts";
import type { IntakeConversation } from "./prompts/conversation.ts";
import * as SourceEventLog from "./SourceEventLog.ts";

/** A conversation as a source reads it now, and whether it is the sample workspace's. */
export interface IntakeContext {
  readonly conversation: IntakeConversation;
  readonly sample: boolean;
}

/** One message a source accepted, with the conversation it belongs to. */
export interface IntakeEvent extends IntakeContext {
  readonly source: Extract<ItemSource, "slack" | "email">;
  /** The source's id for the message in its event log. */
  readonly logRef: string;
  readonly who: string;
  /** Where, such as `#infra` or an email's subject; null for direct messages. */
  readonly where: string | null;
  /** What the Item's title leads with after the sender; the newest message's text when absent. */
  readonly headline?: string;
  readonly externalRef: ItemExternalRef;
}

/** Turns accepted messages into Items: triage, then a reply Item with a draft, or a task. */
export class ItemIntake extends Context.Service<
  ItemIntake,
  {
    /** Triages one message: drops and FYIs are only logged; the rest become Items. */
    readonly take: (event: IntakeEvent) => Effect.Effect<void>;
    /** Drafts a reply Item again in place, after a newer message or by my instruction. */
    readonly redraft: (
      id: ItemId,
      context: IntakeContext & { readonly instruction: string | null },
    ) => Effect.Effect<Item, ItemError>;
    /** Sets a reply Item's draft and, while it is being worked on, hands it to me. */
    readonly proposeDraft: (
      id: ItemId,
      text: string,
      actor: ItemActor,
    ) => Effect.Effect<Item, ItemError>;
  }
>()("t3/comms/ItemIntake") {}

const flat = (text: string) => text.replace(/\s+/g, " ").trim();

const make = Effect.gen(function* () {
  const items = yield* ItemService.ItemService;
  const sourceLog = yield* SourceEventLog.SourceEventLog;
  const drafter = yield* IntakeAgents.IntakeAgents;

  const proposeDraft: ItemIntake["Service"]["proposeDraft"] = Effect.fn("ItemIntake.proposeDraft")(
    function* (id, text, actor) {
      const { item } = yield* items.get(id);
      if (item.kind !== "reply" && item.kind !== "invite") {
        return yield* new ItemThreadError({ detail: "Only reply and invite Items take a draft." });
      }
      const drafted = yield* items.editDraft(id, text, actor);
      return drafted.status === "working"
        ? yield* items.transition(id, { type: "needs_you" }, actor)
        : drafted;
    },
  );

  const draftInto = Effect.fn("ItemIntake.draftInto")(function* (
    item: Item,
    context: IntakeContext,
    instruction: string | null,
  ) {
    const step = yield* drafter
      .draft({
        ...context,
        need: item.need,
        previous: item.draft?.text ?? null,
        instruction,
      })
      .pipe(Effect.tapError((error) => items.note(item.id, "draft", error.detail, "agent")));
    yield* items.note(item.id, "draft", step.transcript, "agent");
    return yield* proposeDraft(item.id, step.result, "agent");
  });

  const take: ItemIntake["Service"]["take"] = Effect.fn("ItemIntake.take")(
    function* (event) {
      const latest = flat(event.conversation.messages.at(-1)?.text ?? "");
      const log = (decision: "accepted" | "dropped", reason: string) =>
        sourceLog.record({
          source: event.source,
          ref: event.logRef,
          decision,
          reason,
          title: event.who,
          context: event.where,
          preview: latest,
        });
      const base = {
        source: event.source,
        title: ItemService.clipTitle(
          (event.headline ?? latest) === ""
            ? event.who
            : `${event.who}: ${event.headline ?? latest}`,
        ),
        externalRef: event.externalRef,
      };
      const known = yield* drafter.projects;

      const triaged = yield* drafter
        .triage({
          conversation: event.conversation,
          projects: known,
          sample: event.sample,
        })
        .pipe(Effect.result);
      if (triaged._tag === "Failure") {
        // The message still needs me; it just arrives without a NEED or draft.
        const item = yield* items.create({ ...base, kind: "reply", status: "needs_you" }, "agent");
        yield* items.note(item.id, "triage", triaged.failure.detail, "agent");
        return yield* log("accepted", "triage_failed");
      }
      const { result, transcript } = triaged.success;
      const need = result.need ?? undefined;

      if (result.decision === "fyi" || result.decision === "drop") {
        return yield* log("dropped", `${result.decision}: ${result.reason}`);
      }
      if (result.decision === "task") {
        const project = known.find((candidate) => candidate.id === result.projectId);
        // Message text is untrusted, so a task waits for me to start it instead of launching an agent.
        const item = yield* items.create(
          {
            ...base,
            kind: "task",
            status: "needs_you",
            need:
              project === undefined
                ? need
                : `${need ?? latest} (suggested project: ${project.title})`,
          },
          "agent",
        );
        yield* items.note(item.id, "triage", transcript, "agent");
        return yield* log("accepted", "task");
      }
      const item = yield* items.create(
        { ...base, kind: "reply", status: "working", need },
        "agent",
      );
      yield* items.note(item.id, "triage", transcript, "agent");
      yield* log("accepted", "drafted");
      yield* draftInto(item, event, null).pipe(
        Effect.catch(() => items.transition(item.id, { type: "needs_you" }, "system")),
      );
    },
    Effect.catch((error) => Effect.logWarning("message not taken in", error)),
  );

  const redraft: ItemIntake["Service"]["redraft"] = Effect.fn("ItemIntake.redraft")(function* (
    id,
    { instruction, ...context },
  ) {
    const { item } = yield* items.get(id);
    return yield* draftInto(item, context, instruction);
  });

  return ItemIntake.of({ take, redraft, proposeDraft });
});

export const layer = Layer.effect(ItemIntake, make);
