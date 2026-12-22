import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";
import * as Migrator from "effect/sql/Migrator";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";

import * as ServerConfig from "../config.ts";
import Migration0001 from "./migrations/001_Init.ts";
import Migration0002 from "./migrations/002_Items.ts";
import Migration0003 from "./migrations/003_ItemFlag.ts";
import Migration0004 from "./migrations/004_Permissions.ts";
import Migration0005 from "./migrations/005_Sources.ts";
import Migration0006 from "./migrations/006_ItemEventDetail.ts";
import Migration0007 from "./migrations/007_Email.ts";
import Migration0008 from "./migrations/008_Invites.ts";
import Migration0009 from "./migrations/009_Library.ts";
import Migration0010 from "./migrations/010_LibraryCuration.ts";
import Migration0011 from "./migrations/011_TriageRules.ts";

// Fork-owned tables live in their own file with their own migration list: upstream's migrator
// refuses databases that recorded migration ids it doesn't know, and fork ids would collide with
// upstream's next ones.
const migrations = Migrator.fromRecord({
  "1_Init": Migration0001,
  "2_Items": Migration0002,
  "3_ItemFlag": Migration0003,
  "4_Permissions": Migration0004,
  "5_Sources": Migration0005,
  "6_ItemEventDetail": Migration0006,
  "7_Email": Migration0007,
  "8_Invites": Migration0008,
  "9_Library": Migration0009,
  "10_LibraryCuration": Migration0010,
  "11_TriageRules": Migration0011,
});

export class HandledDatabase extends Context.Service<
  HandledDatabase,
  { readonly sql: SqlClient.SqlClient }
>()("t3/handled/HandledDatabase") {}

const make = Effect.fn("HandledDatabase.make")(function* (filename: string) {
  const services = yield* Layer.build(
    NodeSqliteClient.layer({ filename, readerWorker: true, writerWorker: true }),
  );
  const sql = Context.get(services, SqlClient.SqlClient);
  yield* Effect.gen(function* () {
    yield* sql`PRAGMA busy_timeout = 5000;`;
    yield* sql`PRAGMA foreign_keys = ON;`;
    yield* sql`PRAGMA journal_mode = WAL;`;
    yield* sql`PRAGMA synchronous = NORMAL;`;
    yield* Migrator.make({})({ loader: migrations });
  }).pipe(Effect.provideService(SqlClient.SqlClient, sql));
  return { sql };
});

export const layerFromPath = (filename: string) => Layer.effect(HandledDatabase, make(filename));

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const path = yield* Path.Path;
    return layerFromPath(path.join(stateDir, "handled.sqlite"));
  }),
);
