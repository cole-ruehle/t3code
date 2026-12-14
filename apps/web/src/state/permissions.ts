import { createPermissionEnvironmentAtoms } from "@t3tools/client-runtime/state/permissions";

import { connectionAtomRuntime } from "../connection/runtime";

export const permissionEnvironment = createPermissionEnvironmentAtoms(connectionAtomRuntime);
