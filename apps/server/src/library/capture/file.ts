import { LibraryCaptureError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import type { Captured } from "./source.ts";

const TEXT_EXTENSIONS = new Set([".md", ".markdown", ".txt"]);
const MAX_BYTES = 2_000_000;

/** A Markdown or plain text file, titled by its first heading. PDFs need a text extractor we lack. */
export const captureFile = Effect.fn("captureFile")(function* (filePath: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (!path.isAbsolute(filePath)) {
    return yield* new LibraryCaptureError({ detail: "Give the file's absolute path." });
  }
  const extension = path.extname(filePath).toLowerCase();
  if (!TEXT_EXTENSIONS.has(extension)) {
    return yield* new LibraryCaptureError({
      detail: "Only Markdown and plain text files (.md, .txt) can be saved.",
    });
  }
  const unreadable = () => new LibraryCaptureError({ detail: "The file could not be read." });
  const info = yield* fs.stat(filePath).pipe(Effect.mapError(unreadable));
  if (info.type !== "File") return yield* unreadable();
  if (Number(info.size) > MAX_BYTES) {
    return yield* new LibraryCaptureError({ detail: "The file is larger than 2 MB." });
  }
  const text = (yield* fs.readFileString(filePath).pipe(Effect.mapError(unreadable))).replaceAll(
    "\r\n",
    "\n",
  );
  const heading = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
  return {
    title: heading ?? path.basename(filePath, extension),
    kind: extension === ".txt" ? "text file" : "Markdown document",
    text,
    sourceUri: `file://${filePath}`,
    sample: false,
  } satisfies Captured;
});
