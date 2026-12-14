import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** An environment's email connection, its recent events, and the commands that change it. */
export function createEmailEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    status: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:email:status",
      tag: WS_METHODS.emailStatus,
    }),
    events: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:email:events",
      tag: WS_METHODS.emailEvents,
    }),
    authorize: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:email:authorize",
      tag: WS_METHODS.emailAuthorize,
    }),
    connect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:email:connect",
      tag: WS_METHODS.emailConnect,
    }),
    disconnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:email:disconnect",
      tag: WS_METHODS.emailDisconnect,
    }),
    sampleEvent: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:email:sample-event",
      tag: WS_METHODS.emailSampleEvent,
    }),
  };
}
