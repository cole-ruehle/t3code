import { type EnvironmentId, WS_METHODS } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { Atom, type AtomRegistry } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { createEnvironmentRpcCommand, createEnvironmentRpcQueryAtomFamily } from "./runtime.ts";

/** My triage rules, and the commands that change them; the list reloads after each change. */
export function createTriageRuleEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  const revision = Atom.family((_environmentId: EnvironmentId) =>
    Atom.make(0).pipe(Atom.keepAlive),
  );
  const changed = (
    { environmentId }: { readonly environmentId: EnvironmentId },
    registry: AtomRegistry.AtomRegistry,
  ) => Effect.sync(() => registry.update(revision(environmentId), (count) => count + 1));

  return {
    list: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:triage-rules:list",
      tag: WS_METHODS.triageRulesList,
      staleTimeMs: 0,
      refreshTrigger: ({ environmentId }) => revision(environmentId),
    }),
    save: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:triage-rules:save",
      tag: WS_METHODS.triageRulesSave,
      onSuccess: changed,
    }),
    remove: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:triage-rules:remove",
      tag: WS_METHODS.triageRulesRemove,
      onSuccess: changed,
    }),
  };
}
