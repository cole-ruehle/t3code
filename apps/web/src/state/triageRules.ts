import { createTriageRuleEnvironmentAtoms } from "@t3tools/client-runtime/state/triageRules";

import { connectionAtomRuntime } from "../connection/runtime";

export const triageRuleEnvironment = createTriageRuleEnvironmentAtoms(connectionAtomRuntime);
