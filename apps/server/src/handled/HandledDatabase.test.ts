// oxlint-disable effecttsgo/node-builtin-import -- makes a temp database dir synchronously
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as HandledDatabase from "./HandledDatabase.ts";

const tables = Effect.gen(function* () {
  const { sql } = yield* HandledDatabase.HandledDatabase;
  return yield* sql<{ readonly name: string }>`
    SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name
  `;
});

it.effect("migrates its own file and reopens it without rerunning migrations", () => {
  const dbPath = NodePath.join(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-handled-")),
    "handled.sqlite",
  );
  return Effect.gen(function* () {
    const first = yield* tables.pipe(Effect.provide(HandledDatabase.layerFromPath(dbPath)));
    const second = yield* tables.pipe(Effect.provide(HandledDatabase.layerFromPath(dbPath)));
    expect(first.map((row) => row.name)).toContain("handled_meta");
    expect(second).toEqual(first);
  });
});
