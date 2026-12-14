import { WS_METHODS } from "@t3tools/contracts";
import type { Atom } from "effect/reactivity";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";

/** An environment's permission rules, live, and the command that changes them. */
export function createPermissionEnvironmentAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) {
  return {
    permissionRules: createEnvironmentRpcSubscriptionAtomFamily(runtime, {
      label: "environment-data:permissions:rules",
      tag: WS_METHODS.permissionsSubscribeRules,
    }),
    setPermissionRules: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:permissions:set-rules",
      tag: WS_METHODS.permissionsSetRules,
    }),
  };
}
