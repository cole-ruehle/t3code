import { createFileRoute } from "@tanstack/react-router";

import { LibraryPage } from "../components/library/LibraryPage";

export const Route = createFileRoute("/_chat/library")({
  validateSearch: (search: Record<string, unknown>): { q?: string; entry?: string } => ({
    ...(typeof search.q === "string" ? { q: search.q } : {}),
    ...(typeof search.entry === "string" ? { entry: search.entry } : {}),
  }),
  component: LibraryPage,
});
