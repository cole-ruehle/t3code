import { createLibraryEnvironmentAtoms } from "@t3tools/client-runtime/state/library";

import { connectionAtomRuntime } from "../connection/runtime";

export const libraryEnvironment = createLibraryEnvironmentAtoms(connectionAtomRuntime);
