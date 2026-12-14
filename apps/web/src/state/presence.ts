import { useAtomValue } from "@effect/atom-react";
import { createPresenceEnvironmentAtoms } from "@t3tools/client-runtime/state/presence";
import type { EnvironmentId, PresenceState } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";

import { connectionAtomRuntime } from "../connection/runtime";
import { primaryEnvironmentIdAtom } from "./primaryEnvironment";

export const presenceEnvironment = createPresenceEnvironmentAtoms(connectionAtomRuntime);

const NO_INPUT = {};

/** This computer's presence; null until known, or when its server has no presence. */
const primaryPresenceAtom = Atom.make(
  (get): { readonly environmentId: EnvironmentId; readonly state: PresenceState } | null => {
    const environmentId = get(primaryEnvironmentIdAtom);
    if (environmentId === null) return null;
    const state = AsyncResult.getOrElse(
      get(presenceEnvironment.presence({ environmentId, input: NO_INPUT })),
      () => null,
    );
    return state === null ? null : { environmentId, state };
  },
).pipe(Atom.withLabel("web-primary-presence"));

export function usePrimaryPresence() {
  return useAtomValue(primaryPresenceAtom);
}
