import {
  type ItemAction,
  ItemActor,
  type ItemCreateInput,
  type ItemDetail,
  ItemDraft,
  ItemEvent,
  type ItemProvenance,
  ItemExternalRef,
  ItemFlag,
  ItemId,
  ItemKind,
  ItemNotFoundError,
  ItemSource,
  ItemStatus,
  ItemStorageError,
  type ItemStreamEvent,
  type ItemSummary,
  type ItemError,
  type ItemPermissionAction,
  type ItemInviteAction,
  type ItemReplyAction,
  type ItemThreadAction,
  type Item,
  IsoDateTime,
  ProjectId,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlSchema from "effect/sql/SqlSchema";
import * as Stream from "effect/Stream";

import * as HandledDatabase from "../handled/HandledDatabase.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import { nextItemStatus } from "./itemLifecycle.ts";

export type ItemTransitionInput =
  | Exclude<
      ItemAction,
      | { readonly type: "editDraft" | "saveToLibrary" }
      | ItemThreadAction
      | ItemPermissionAction
      | ItemReplyAction
      | ItemInviteAction
    >
  | { readonly type: "start" | "drop" | "resume" }
  | { readonly type: "needs_you"; readonly need?: string; readonly flag?: ItemFlag }
  | { readonly type: "send"; readonly outcome: string; readonly externalRef: ItemExternalRef }
  | { readonly type: "undoSend"; readonly externalRef: ItemExternalRef }
  | {
      readonly type: "respond" | "cancel";
      readonly outcome: string;
      readonly externalRef: ItemExternalRef;
    }
  | {
      readonly type: "reschedule";
      readonly title: string;
      readonly need: string;
      readonly externalRef: ItemExternalRef;
    };

const TITLE_LIMIT = 80;

export const clipTitle = (text: string) =>
  text.length <= TITLE_LIMIT ? text : `${text.slice(0, TITLE_LIMIT - 1).trimEnd()}…`;

/** The task Item a thread was started for. Agents also link threads to follow-ups they file. */
export const isOwnTask = (threadId: ThreadId) => (item: Item) =>
  item.kind === "task" && item.source !== "agent" && item.threadIds[0] === threadId;

// Bounds the subscription's first payload; older Items stay reachable through items.get.
const SNAPSHOT_LIMIT = 500;

export class ItemService extends Context.Service<
  ItemService,
  {
    /** The newest Items as one snapshot, then each changed Item as it changes. */
    readonly subscribe: () => Stream.Stream<ItemStreamEvent, ItemError>;
    readonly list: (input: {
      readonly statuses?: ReadonlyArray<ItemStatus> | undefined;
      readonly limit: number;
    }) => Effect.Effect<ReadonlyArray<ItemSummary>, ItemError>;
    readonly get: (id: ItemId) => Effect.Effect<ItemDetail, ItemError>;
    readonly create: (input: ItemCreateInput, actor: ItemActor) => Effect.Effect<Item, ItemError>;
    readonly transition: (
      id: ItemId,
      action: ItemTransitionInput,
      actor: ItemActor,
    ) => Effect.Effect<Item, ItemError>;
    /** Items whose draft was written with this memory or reference, newest first. */
    readonly usingLibraryEntry: (
      libraryId: string,
    ) => Effect.Effect<ReadonlyArray<ItemSummary>, ItemError>;
    /** Every Item linked to the thread, its own task and the decisions it raised. */
    readonly linkedTo: (threadId: ThreadId) => Effect.Effect<ReadonlyArray<Item>, ItemError>;
    /** Adds a timeline entry, such as a model's prompt and reply, without changing status. */
    readonly note: (
      id: ItemId,
      action: string,
      detail: string,
      actor: ItemActor,
    ) => Effect.Effect<void, ItemError>;
    /**
     * Replaces the draft text without changing status; each save is a new revision. An agent's
     * draft is its proposal and replaces the provenance; my edits keep both.
     */
    readonly editDraft: (
      id: ItemId,
      text: string,
      actor: ItemActor,
      provenance?: ReadonlyArray<ItemProvenance>,
    ) => Effect.Effect<Item, ItemError>;
  }
>()("t3/items/ItemService") {}

const ItemRow = Schema.Struct({
  id: ItemId,
  kind: ItemKind,
  source: ItemSource,
  status: ItemStatus,
  title: Schema.String,
  need: Schema.NullOr(Schema.String),
  outcome: Schema.NullOr(Schema.String),
  flag: Schema.NullOr(ItemFlag),
  externalRef: Schema.NullOr(Schema.fromJsonString(ItemExternalRef)),
  threadIds: Schema.fromJsonString(Schema.Array(ThreadId)),
  projectId: Schema.NullOr(ProjectId),
  snoozedUntil: Schema.NullOr(IsoDateTime),
  seenAt: Schema.NullOr(IsoDateTime),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
  draft: Schema.NullOr(Schema.fromJsonString(ItemDraft)),
});

const toSummary = ({ draft, ...item }: Item): ItemSummary => ({
  ...item,
  hasDraft: draft !== null,
});

const storageError = (operation: string) => (cause: unknown) =>
  new ItemStorageError({ operation, cause });

const make = Effect.gen(function* () {
  const { sql } = yield* HandledDatabase.HandledDatabase;
  const random = yield* SecureRandom.SecureRandom;
  const scheduler = yield* Scheduler.Scheduler;
  const changes = yield* PubSub.unbounded<ItemSummary>();
  // Transitions read a status and then write; one writer keeps two actions from both passing.
  const writer = yield* Semaphore.make(1);

  const selectItems = sql`
    SELECT
      id, kind, source, status, title, need, outcome, flag,
      external_ref_json AS "externalRef",
      (
        SELECT json_group_array(thread_id ORDER BY is_primary DESC, rowid)
        FROM item_threads WHERE item_threads.item_id = items.id
      ) AS "threadIds",
      project_id AS "projectId",
      snoozed_until AS "snoozedUntil",
      seen_at AS "seenAt",
      created_at AS "createdAt",
      updated_at AS "updatedAt",
      draft_json AS "draft"
    FROM items
  `;

  const findItem = SqlSchema.findOneOption({
    Request: ItemId,
    Result: ItemRow,
    execute: (id) => sql`${selectItems} WHERE id = ${id}`,
  });

  const findEvents = SqlSchema.findAll({
    Request: ItemId,
    Result: ItemEvent,
    execute: (id) => sql`
      SELECT action, actor, from_status AS "fromStatus", to_status AS "toStatus", created_at AS "at",
        detail
      FROM item_events WHERE item_id = ${id} ORDER BY id
    `,
  });

  const linkedRows = SqlSchema.findAll({
    Request: ThreadId,
    Result: ItemRow,
    execute: (threadId) => sql`
      ${selectItems}
      WHERE id IN (SELECT item_id FROM item_threads WHERE thread_id = ${threadId})
    `,
  });

  const listRows = SqlSchema.findAll({
    Request: Schema.Struct({ statuses: Schema.Array(ItemStatus), limit: Schema.Int }),
    Result: ItemRow,
    execute: ({ statuses, limit }) => sql`
      ${selectItems}
      ${statuses.length === 0 ? sql`` : sql`WHERE ${sql.in("status", statuses)}`}
      ORDER BY updated_at DESC LIMIT ${limit}
    `,
  });

  const provenanceRows = SqlSchema.findAll({
    Request: Schema.String,
    Result: ItemRow,
    execute: (libraryId) => sql`
      ${selectItems}
      WHERE EXISTS (
        SELECT 1 FROM json_each(items.draft_json, '$.provenance') AS used
        WHERE json_extract(used.value, '$.id') = ${libraryId}
      )
      ORDER BY updated_at DESC LIMIT 50
    `,
  });

  const usingLibraryEntry: ItemService["Service"]["usingLibraryEntry"] = (libraryId) =>
    provenanceRows(libraryId).pipe(
      Effect.map((rows) => rows.map(toSummary)),
      Effect.mapError(storageError("list")),
    );

  const requireItem = (id: ItemId) =>
    findItem(id).pipe(
      Effect.mapError(storageError("read")),
      Effect.flatMap((item) =>
        item._tag === "Some"
          ? Effect.succeed(item.value)
          : Effect.fail(new ItemNotFoundError({ id })),
      ),
    );

  const insertEvent = (event: {
    readonly id: ItemId;
    readonly action: string;
    readonly actor: ItemActor;
    readonly from: ItemStatus | null;
    readonly to: ItemStatus;
    readonly at: string;
    readonly detail?: string;
  }) => sql`
    INSERT INTO item_events (item_id, action, actor, from_status, to_status, created_at, detail)
    VALUES (${event.id}, ${event.action}, ${event.actor}, ${event.from}, ${event.to}, ${event.at},
      ${event.detail ?? null})
  `;

  const publishCurrent = (id: ItemId) =>
    requireItem(id).pipe(Effect.tap((item) => PubSub.publish(changes, toSummary(item))));

  const encodeDraft = Schema.encodeEffect(ItemRow.fields.draft);
  const encodeExternalRef = Schema.encodeEffect(ItemRow.fields.externalRef);

  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const list: ItemService["Service"]["list"] = Effect.fn("ItemService.list")(function* (input) {
    const rows = yield* listRows({ statuses: input.statuses ?? [], limit: input.limit }).pipe(
      Effect.mapError(storageError("list")),
    );
    return rows.map(toSummary);
  });

  const subscribe: ItemService["Service"]["subscribe"] = () =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Subscribe before reading so a change made during the read is still delivered.
        const subscription = yield* PubSub.subscribe(changes);
        return Stream.concat(
          Stream.fromEffect(
            list({ limit: SNAPSHOT_LIMIT }).pipe(
              Effect.map((items): ItemStreamEvent => ({ type: "snapshot", items })),
            ),
          ),
          Stream.fromSubscription(subscription).pipe(
            Stream.map((item): ItemStreamEvent => ({ type: "upserted", item })),
          ),
        );
      }),
    );

  const get: ItemService["Service"]["get"] = Effect.fn("ItemService.get")(function* (id) {
    const item = yield* requireItem(id);
    const events = yield* findEvents(id).pipe(Effect.mapError(storageError("read")));
    return { item, events };
  });

  const create: ItemService["Service"]["create"] = Effect.fn("ItemService.create")(
    function* (input, actor) {
      const id = ItemId.make(`item:${yield* random.uuidV4()}`);
      const status = input.status ?? "triaging";
      const now = yield* nowIso;
      const threadIds = [...new Set(input.threadIds ?? [])];
      const [draftJson, externalRefJson] = yield* Effect.all([
        encodeDraft(input.draft ?? null),
        encodeExternalRef(input.externalRef ?? null),
      ]).pipe(Effect.mapError(storageError("create")));
      yield* Effect.all([
        sql`
          INSERT INTO items (
            id, kind, source, status, title, need, draft_json, external_ref_json, project_id,
            created_at, updated_at
          ) VALUES (
            ${id}, ${input.kind}, ${input.source}, ${status}, ${input.title}, ${input.need ?? null},
            ${draftJson}, ${externalRefJson},
            ${input.projectId ?? null}, ${now}, ${now}
          )
        `,
        ...threadIds.map(
          (threadId, index) => sql`
            INSERT INTO item_threads (item_id, thread_id, is_primary)
            VALUES (${id}, ${threadId}, ${index === 0 ? 1 : 0})
          `,
        ),
        insertEvent({ id, action: "create", actor, from: null, to: status, at: now }),
      ]).pipe(sql.withTransaction, Effect.mapError(storageError("create")));
      return yield* publishCurrent(id);
    },
  );

  const transition: ItemService["Service"]["transition"] = Effect.fn("ItemService.transition")(
    function* (id, action, actor) {
      yield* Effect.annotateCurrentSpan({ "item.id": id, "item.action": action.type });
      return yield* writer.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* requireItem(id);
          const to = yield* nextItemStatus(current.status, action.type);
          const now = yield* nowIso;
          const snoozedUntil =
            action.type === "snooze" ? DateTime.formatIso(DateTime.makeUnsafe(action.until)) : null;
          const outcome =
            action.type === "complete" ||
            action.type === "send" ||
            action.type === "respond" ||
            action.type === "cancel"
              ? (action.outcome ?? null)
              : null;
          const externalRef =
            "externalRef" in action
              ? yield* encodeExternalRef(action.externalRef).pipe(
                  Effect.mapError(storageError("update")),
                )
              : null;
          const flag =
            action.type === "needs_you"
              ? (action.flag ?? null)
              : to === "working"
                ? null
                : current.flag;
          const need =
            action.type === "needs_you"
              ? (action.need ?? current.need)
              : action.type === "reschedule"
                ? action.need
                : action.type === "resume"
                  ? null
                  : current.need;
          const clearsOutcome = action.type === "undoSend" || action.type === "reschedule";
          yield* Effect.all([
            sql`
              UPDATE items SET
                status = ${to},
                title = ${action.type === "reschedule" ? action.title : current.title},
                snoozed_until = ${snoozedUntil},
                outcome = ${clearsOutcome ? null : sql`COALESCE(${outcome}, outcome)`},
                external_ref_json = COALESCE(${externalRef}, external_ref_json),
                flag = ${flag},
                need = ${need},
                updated_at = ${now}
              WHERE id = ${id}
            `,
            insertEvent({ id, action: action.type, actor, from: current.status, to, at: now }),
          ]).pipe(sql.withTransaction, Effect.mapError(storageError("update")));
          return yield* publishCurrent(id);
        }),
      );
    },
  );

  const linkedTo: ItemService["Service"]["linkedTo"] = (threadId) =>
    linkedRows(threadId).pipe(Effect.mapError(storageError("read")));

  const note: ItemService["Service"]["note"] = Effect.fn("ItemService.note")(
    function* (id, action, detail, actor) {
      const current = yield* requireItem(id);
      yield* insertEvent({
        id,
        action,
        actor,
        from: current.status,
        to: current.status,
        at: yield* nowIso,
        detail,
      }).pipe(Effect.mapError(storageError("update")));
    },
  );

  const editDraft: ItemService["Service"]["editDraft"] = Effect.fn("ItemService.editDraft")(
    function* (id, text, actor, provenance = []) {
      yield* Effect.annotateCurrentSpan({ "item.id": id });
      return yield* writer.withPermits(1)(
        Effect.gen(function* () {
          const current = yield* requireItem(id);
          if (current.draft?.text === text && actor !== "agent") return current;
          const base = current.draft ?? { attachments: [], provenance: [], revision: 0 };
          const draft: ItemDraft =
            actor === "agent"
              ? { ...base, text, provenance, proposed: text, revision: base.revision + 1 }
              : { ...base, text, revision: base.revision + 1 };
          const now = yield* nowIso;
          const draftJson = yield* encodeDraft(draft).pipe(Effect.mapError(storageError("update")));
          yield* Effect.all([
            sql`UPDATE items SET draft_json = ${draftJson}, updated_at = ${now} WHERE id = ${id}`,
            insertEvent({
              id,
              action: "editDraft",
              actor,
              from: current.status,
              to: current.status,
              at: now,
            }),
          ]).pipe(sql.withTransaction, Effect.mapError(storageError("update")));
          return yield* publishCurrent(id);
        }),
      );
    },
  );

  // Snoozes live in the table, so ones that came due while the server was down wake on start.
  const wakeSnoozed = Effect.fn("ItemService.wakeSnoozed")(function* () {
    const now = yield* nowIso;
    const due = yield* sql<{ readonly id: ItemId }>`
      SELECT id FROM items WHERE status = 'snoozed' AND snoozed_until <= ${now}
    `.pipe(Effect.mapError(storageError("read")));
    yield* Effect.forEach(due, ({ id }) => transition(id, { type: "unsnooze" }, "system"), {
      discard: true,
    });
  });
  yield* scheduler.register("item-snooze-wake", wakeSnoozed());

  return ItemService.of({
    subscribe,
    list,
    get,
    create,
    transition,
    usingLibraryEntry,
    linkedTo,
    note,
    editDraft,
  });
});

export const layer = Layer.effect(ItemService, make);
