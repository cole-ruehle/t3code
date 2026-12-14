import { htmlToText } from "@t3tools/comm-email";
import { LibraryCaptureError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import { HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

import type { Captured } from "./source.ts";

const MAX_CHARS = 2_000_000;

const readable = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

/** A page fetched once and flattened to readable text; HTML and plain text only. */
export const captureUrl = Effect.fn("captureUrl")(
  function* (url: string) {
    const http = yield* HttpClient.HttpClient;
    const failed = () => new LibraryCaptureError({ detail: "The page could not be fetched." });
    const response = yield* http
      .execute(HttpClientRequest.get(url, { headers: { accept: "text/html, text/plain" } }))
      .pipe(Effect.flatMap(HttpClientResponse.filterStatusOk), Effect.mapError(failed));
    const type = response.headers["content-type"]?.toLowerCase() ?? "";
    const html = type.includes("html");
    if (!html && !type.startsWith("text/")) {
      return yield* new LibraryCaptureError({ detail: "Only HTML and text pages can be saved." });
    }
    const body = yield* response.text.pipe(Effect.mapError(failed));
    if (body.length > MAX_CHARS) {
      return yield* new LibraryCaptureError({ detail: "The page is too large to save." });
    }
    const title = html ? htmlToText(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(body)?.[1] ?? "") : "";
    return {
      title: title === "" ? url : title,
      kind: "web page",
      text: readable(html ? htmlToText(body) : body),
      sourceUri: url,
      sample: false,
    } satisfies Captured;
  },
  Effect.timeoutOrElse({
    duration: "30 seconds",
    orElse: () =>
      Effect.fail(new LibraryCaptureError({ detail: "The page took too long to load." })),
  }),
);
