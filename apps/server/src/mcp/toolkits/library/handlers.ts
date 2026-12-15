import * as Effect from "effect/Effect";

import * as LibraryService from "../../../library/LibraryService.ts";
import * as ReferenceService from "../../../library/ReferenceService.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { LibraryToolkit } from "./tools.ts";

const storageUnavailable = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.catchTags({ LibraryStorageError: () => Effect.fail(unavailable()) }));

export const layer = McpToolAccess.toLayer(LibraryToolkit, {
  library_search: McpToolAccess.reads((input) =>
    Effect.flatMap(LibraryService.LibraryService, (library) =>
      library
        .search(input)
        .pipe(
          Effect.tap((result) =>
            library.markUsed(
              result.hits.map((hit) => (hit.type === "memory" ? hit.memory.id : hit.reference.id)),
            ),
          ),
        ),
    ).pipe(storageUnavailable),
  ),
  reference_add: McpToolAccess.writesWithCapability((input) =>
    Effect.flatMap(ReferenceService.ReferenceService, (references) => references.add(input)).pipe(
      storageUnavailable,
    ),
  ),
  reference_read: McpToolAccess.reads(({ id }) =>
    Effect.flatMap(ReferenceService.ReferenceService, (references) => references.read(id)).pipe(
      storageUnavailable,
    ),
  ),
  memory_write: McpToolAccess.writesWithCapability((input) =>
    Effect.flatMap(LibraryService.LibraryService, (library) => library.writeMemory(input)).pipe(
      storageUnavailable,
    ),
  ),
  memory_forget: McpToolAccess.writesWithCapability(({ id }) =>
    Effect.flatMap(LibraryService.LibraryService, (library) => library.forget(id)).pipe(
      Effect.as({}),
      storageUnavailable,
    ),
  ),
  library_stats: McpToolAccess.reads(() =>
    Effect.flatMap(LibraryService.LibraryService, (library) => library.stats).pipe(
      storageUnavailable,
    ),
  ),
  library_health: McpToolAccess.reads(() =>
    Effect.flatMap(LibraryService.LibraryService, (library) => library.health).pipe(
      storageUnavailable,
    ),
  ),
  library_merge: McpToolAccess.writesWithCapability(({ ids }) =>
    Effect.flatMap(LibraryService.LibraryService, (library) => library.merge(ids)).pipe(
      storageUnavailable,
    ),
  ),
});
