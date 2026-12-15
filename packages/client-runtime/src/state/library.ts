import { type EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom, type AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

/** The Library page's reads and the commands that change the library. */
export function createLibraryEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  // Agents change the library too, so reads also revalidate whenever they mount.
  const revision = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make(0).pipe(Atom.keepAlive),
  );
  const refreshTrigger = ({ environmentId }: { readonly environmentId: EnvironmentId }) =>
    revision(environmentId);
  const changed = (
    { environmentId }: { readonly environmentId: EnvironmentId },
    registry: AtomRegistry.AtomRegistry,
  ) => Effect.sync(() => registry.update(revision(environmentId), (count) => count + 1));
  const query = { staleTimeMs: 0, refreshTrigger };

  return {
    stats: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:library:stats",
      tag: WS_METHODS.libraryStats,
      ...query,
    }),
    search: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:library:search",
      tag: WS_METHODS.librarySearch,
      ...query,
    }),
    health: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:library:health",
      tag: WS_METHODS.libraryHealth,
      ...query,
    }),
    browse: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:library:browse",
      tag: WS_METHODS.libraryBrowse,
      ...query,
    }),
    usedBy: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:library:used-by",
      tag: WS_METHODS.libraryUsedBy,
      ...query,
    }),
    act: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:library:act",
      tag: WS_METHODS.libraryAct,
      onSuccess: changed,
    }),
    setUpGardener: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:library:set-up-gardener",
      tag: WS_METHODS.librarySetUpGardener,
    }),
  };
}
