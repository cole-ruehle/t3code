import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** An environment's Slack connection, its recent events, and the commands that change it. */
export function createSlackEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    status: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:slack:status",
      tag: WS_METHODS.slackStatus,
    }),
    events: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:slack:events",
      tag: WS_METHODS.slackEvents,
    }),
    manifest: createEnvironmentRpcQueryAtomFamily(runtime, {
      label: "environment-data:slack:manifest",
      tag: WS_METHODS.slackManifest,
    }),
    connect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:slack:connect",
      tag: WS_METHODS.slackConnect,
    }),
    disconnect: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:slack:disconnect",
      tag: WS_METHODS.slackDisconnect,
    }),
    setWatch: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:slack:set-watch",
      tag: WS_METHODS.slackSetWatch,
    }),
    sampleEvent: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:slack:sample-event",
      tag: WS_METHODS.slackSampleEvent,
    }),
  };
}
