import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** Whether the person is Away from an environment's host, and the commands that change it. */
export function createPresenceEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    presence: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:presence",
      tag: WS_METHODS.presenceSubscribe,
    }),
    pingPresence: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:presence:ping",
      tag: WS_METHODS.presencePing,
    }),
    setPresence: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:presence:set",
      tag: WS_METHODS.presenceSet,
    }),
  };
}
