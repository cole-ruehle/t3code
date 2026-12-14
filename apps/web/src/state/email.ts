import { createEmailEnvironmentAtoms } from "@t3tools/client-runtime/state/email";

import { connectionAtomRuntime } from "../connection/runtime";

export const emailEnvironment = createEmailEnvironmentAtoms(connectionAtomRuntime);
