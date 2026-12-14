const CHUNK_CHARS = 800;
// Bounds the embedding work one reference can queue; its distilled lines still cover the rest.
const MAX_CHUNKS = 120;

/** Paragraph-sized pieces of about 800 characters, for exact-wording search. */
export const chunk = (text: string): ReadonlyArray<string> => {
  const chunks: string[] = [];
  let current = "";
  const flush = () => {
    if (current.trim() !== "") chunks.push(current.trim());
    current = "";
  };
  for (const paragraph of text.split(/\n\s*\n/)) {
    for (let start = 0; start < paragraph.length; start += CHUNK_CHARS) {
      const piece = paragraph.slice(start, start + CHUNK_CHARS);
      if (current.length + piece.length > CHUNK_CHARS) flush();
      current = current === "" ? piece : `${current}\n\n${piece}`;
    }
  }
  flush();
  return chunks.slice(0, MAX_CHUNKS);
};
