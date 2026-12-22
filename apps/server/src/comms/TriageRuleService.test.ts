// oxlint-disable effecttsgo/node-builtin-import -- makes a temp database dir synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { TriageRuleId } from "@t3tools/contracts";
import { expect, it } from "@effect/vitest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as HandledDatabase from "../handled/HandledDatabase.ts";
import * as TriageRuleService from "./TriageRuleService.ts";

const layer = () =>
  TriageRuleService.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        HandledDatabase.layerFromPath(
          NodePath.join(
            NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-triage-rules-")),
            "handled.sqlite",
          ),
        ),
        SecureRandom.layerWebCrypto,
      ),
    ),
  );

it.effect("adds rules last, edits, reorders and removes them", () =>
  Effect.gen(function* () {
    const rules = yield* TriageRuleService.TriageRuleService;
    const prs = yield* rules.save({
      text: "PR review requests → review_pr",
      scope: "all",
      enabled: true,
    });
    const rest = yield* rules.save({
      text: "Everything else → fyi",
      scope: "slack",
      enabled: true,
    });
    expect([prs.position, rest.position]).toEqual([0, 1]);

    const off = yield* rules.save({ id: rest.id, text: rest.text, scope: "email", enabled: false });
    expect(off).toMatchObject({ id: rest.id, scope: "email", enabled: false, position: 1 });

    yield* rules.reorder([rest.id, prs.id]);
    expect((yield* rules.list).map((rule) => rule.id)).toEqual([rest.id, prs.id]);

    yield* rules.remove(rest.id);
    expect((yield* rules.list).map((rule) => rule.id)).toEqual([prs.id]);
    const missing = yield* rules
      .save({ id: TriageRuleId.make("gone"), text: "x", scope: "all", enabled: true })
      .pipe(Effect.flip);
    expect(missing._tag).toBe("TriageRuleNotFoundError");
  }).pipe(Effect.provide(layer())),
);
