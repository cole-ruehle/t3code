import { expect, it } from "@effect/vitest";

import { loadWordPiece } from "./wordpiece.ts";

const vocab = ["[PAD]", "[UNK]", "[CLS]", "[SEP]", "who", "'", "s", "the", "db", "migration"]
  .concat(["##s", "?", "cafe", "mig", "##ra", "##tion"])
  .join("\n");
const id = (token: string) => vocab.split("\n").indexOf(token);

it("matches BERT's uncased tokenizer: punctuation, accents, word pieces, unknowns, truncation", () => {
  const wordPiece = loadWordPiece(vocab);
  expect(wordPiece.encode("Who's the DB migrations?", 512)).toEqual(
    ["[CLS]", "who", "'", "s", "the", "db", "migration", "##s", "?", "[SEP]"].map(id),
  );
  expect(wordPiece.encode("Café  qux\tmigra", 512)).toEqual(
    ["[CLS]", "cafe", "[UNK]", "mig", "##ra", "[SEP]"].map(id),
  );
  expect(wordPiece.encode("the db migration", 4)).toEqual(["[CLS]", "the", "db", "[SEP]"].map(id));
});
