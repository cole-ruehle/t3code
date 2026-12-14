import {
  LibraryForgetInput,
  LibraryMemory,
  LibraryMemoryNotFoundError,
  LibrarySearchInput,
  LibrarySearchResult,
  LibrarySecretError,
  LibraryStats,
  LibraryWriteMemoryInput,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as LibraryService from "../../../library/LibraryService.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const shared = {
  failure: Schema.Union([OrchestratorMcpFailure, LibrarySecretError, LibraryMemoryNotFoundError]),
  failureMode: "return" as const,
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    LibraryService.LibraryService,
  ],
};

const LibrarySearchTool = Tool.make("library_search", {
  ...shared,
  description:
    "Search the user's library: what agents learned about their people, projects, preferences, writing style and decisions, shared across every provider. Call it before asking the user who someone is, who owns something, what was decided, or how they like things done. `query` is a question or topic in plain words, matched by meaning. Hits carry their source.",
  parameters: LibrarySearchInput,
  success: LibrarySearchResult,
})
  .annotate(Tool.Title, "Search library")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

const MemoryWriteTool = Tool.make("memory_write", {
  ...shared,
  description:
    "Save one durable fact to the user's library for every future agent: who someone is or owns, a project detail, a preference, how the user writes, or a decision. `subject` names who or what it is about, `text` is one short self-contained fact, `source` is where you learned it (a link, a thread, or 'the user said'). Search first to avoid duplicates. Never include secrets; credentials are rejected.",
  parameters: LibraryWriteMemoryInput,
  success: LibraryMemory,
})
  .annotate(Tool.Title, "Write memory")
  .annotate(Tool.Destructive, false);

const MemoryForgetTool = Tool.make("memory_forget", {
  ...shared,
  description: "Delete a memory that is wrong or no longer true.",
  parameters: LibraryForgetInput,
  success: Schema.Struct({}),
})
  .annotate(Tool.Title, "Forget memory")
  .annotate(Tool.Destructive, true);

const LibraryStatsTool = Tool.make("library_stats", {
  ...shared,
  description: "How much the library holds: memories by kind, size, and the embedding model.",
  success: LibraryStats,
})
  .annotate(Tool.Title, "Library stats")
  .annotate(Tool.Readonly, true)
  .annotate(Tool.Destructive, false)
  .annotate(Tool.Idempotent, true);

export const LibraryToolkit = Toolkit.make(
  LibrarySearchTool,
  MemoryWriteTool,
  MemoryForgetTool,
  LibraryStatsTool,
);
