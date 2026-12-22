import {
  TriageRule,
  type TriageRuleError,
  TriageRuleId,
  TriageRuleNotFoundError,
  type TriageRuleSaveInput,
  TriageRuleStorageError,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import * as HandledDatabase from "../handled/HandledDatabase.ts";

/** My triage rules, in the order triage reads them. */
export class TriageRuleService extends Context.Service<
  TriageRuleService,
  {
    readonly list: Effect.Effect<ReadonlyArray<TriageRule>, TriageRuleStorageError>;
    readonly save: (input: TriageRuleSaveInput) => Effect.Effect<TriageRule, TriageRuleError>;
    readonly remove: (id: TriageRuleId) => Effect.Effect<void, TriageRuleStorageError>;
    /** Gives each named rule its index in `ids` as its position. */
    readonly reorder: (
      ids: ReadonlyArray<TriageRuleId>,
    ) => Effect.Effect<void, TriageRuleStorageError>;
  }
>()("t3/comms/TriageRuleService") {}

const RuleRow = Schema.Struct({ ...TriageRule.fields, enabled: Schema.BooleanFromBit });

const storageError = (operation: string) => (cause: unknown) =>
  new TriageRuleStorageError({ operation, cause });

const make = Effect.gen(function* () {
  const { sql } = yield* HandledDatabase.HandledDatabase;
  const random = yield* SecureRandom.SecureRandom;

  const readAll = SqlSchema.findAll({
    Request: Schema.Void,
    Result: RuleRow,
    execute: () => sql`
      SELECT id, text, scope, enabled, position, created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM triage_rules ORDER BY position, created_at
    `,
  });

  const readOne = SqlSchema.findOne({
    Request: TriageRuleId,
    Result: RuleRow,
    execute: (id) => sql`
      SELECT id, text, scope, enabled, position, created_at AS "createdAt",
        updated_at AS "updatedAt"
      FROM triage_rules WHERE id = ${id}
    `,
  });

  const list: TriageRuleService["Service"]["list"] = readAll(undefined).pipe(
    Effect.mapError(storageError("read")),
    Effect.withSpan("TriageRuleService.list"),
  );

  const save: TriageRuleService["Service"]["save"] = Effect.fn("TriageRuleService.save")(
    function* ({ id, text, scope, enabled }) {
      const at = DateTime.formatIso(yield* DateTime.now);
      const bit = enabled ? 1 : 0;
      if (id === undefined) {
        const created = TriageRuleId.make(yield* random.uuidV4().pipe(Effect.orDie));
        yield* sql`
          INSERT INTO triage_rules (id, text, scope, enabled, position, created_at, updated_at)
          VALUES (${created}, ${text}, ${scope}, ${bit},
            (SELECT COALESCE(MAX(position) + 1, 0) FROM triage_rules), ${at}, ${at})
        `.pipe(Effect.mapError(storageError("save")));
        return yield* readOne(created).pipe(Effect.mapError(storageError("save")));
      }
      const updated = yield* sql`
        UPDATE triage_rules SET text = ${text}, scope = ${scope}, enabled = ${bit}, updated_at = ${at}
        WHERE id = ${id} RETURNING id
      `.pipe(Effect.mapError(storageError("save")));
      if (updated.length === 0) return yield* new TriageRuleNotFoundError({ id });
      return yield* readOne(id).pipe(Effect.mapError(storageError("save")));
    },
  );

  const remove: TriageRuleService["Service"]["remove"] = Effect.fn("TriageRuleService.remove")(
    function* (id) {
      yield* sql`DELETE FROM triage_rules WHERE id = ${id}`.pipe(
        Effect.mapError(storageError("remove")),
      );
    },
  );

  const reorder: TriageRuleService["Service"]["reorder"] = Effect.fn("TriageRuleService.reorder")(
    function* (ids) {
      yield* Effect.forEach(
        ids,
        (id, position) => sql`UPDATE triage_rules SET position = ${position} WHERE id = ${id}`,
        { discard: true },
      ).pipe(sql.withTransaction, Effect.mapError(storageError("reorder")));
    },
  );

  return TriageRuleService.of({ list, save, remove, reorder });
});

export const layer = Layer.effect(TriageRuleService, make);
