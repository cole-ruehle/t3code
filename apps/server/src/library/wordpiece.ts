const MAX_WORD_CHARS = 100;

export type WordPiece = {
  /** `[CLS] … [SEP]` ids, cut to `maxTokens` including both markers. */
  readonly encode: (text: string, maxTokens: number) => number[];
};

const isPunctuation = (char: string) => {
  const code = char.codePointAt(0) ?? 0;
  return (
    (code >= 33 && code <= 47) ||
    (code >= 58 && code <= 64) ||
    (code >= 91 && code <= 96) ||
    (code >= 123 && code <= 126) ||
    /\p{P}/u.test(char)
  );
};

const isCjk = (code: number) =>
  (code >= 0x4e00 && code <= 0x9fff) ||
  (code >= 0x3400 && code <= 0x4dbf) ||
  (code >= 0x20000 && code <= 0x2a6df) ||
  (code >= 0x2a700 && code <= 0x2ceaf) ||
  (code >= 0xf900 && code <= 0xfaff) ||
  (code >= 0x2f800 && code <= 0x2fa1f);

// BERT's uncased BasicTokenizer: drop control characters, split CJK and punctuation into their
// own words, lowercase and strip accents.
function basicWords(text: string): string[] {
  let spaced = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code === 0 || code === 0xfffd || (/\p{C}/u.test(char) && !/\s/u.test(char))) continue;
    spaced += /\s/u.test(char) ? " " : isCjk(code) ? ` ${char} ` : char;
  }
  const words: string[] = [];
  for (const raw of spaced.split(" ")) {
    if (raw === "") continue;
    const word = raw
      .toLowerCase()
      .normalize("NFD")
      .replace(/\p{Mn}/gu, "");
    let current = "";
    for (const char of word) {
      if (!isPunctuation(char)) {
        current += char;
        continue;
      }
      if (current) words.push(current);
      words.push(char);
      current = "";
    }
    if (current) words.push(current);
  }
  return words;
}

/** Reads a BERT `vocab.txt`: one token per line, its line number is its id. */
export function loadWordPiece(vocabText: string): WordPiece {
  const vocab = new Map<string, number>();
  vocabText.split("\n").forEach((line, index) => {
    const token = line.replace(/\r$/, "");
    if (token !== "" && !vocab.has(token)) vocab.set(token, index);
  });
  const special = (token: string) => {
    const id = vocab.get(token);
    if (id === undefined) throw new Error(`vocab lacks ${token}`);
    return id;
  };
  const cls = special("[CLS]");
  const sep = special("[SEP]");
  const unk = special("[UNK]");

  const pieces = (word: string): number[] => {
    const chars = Array.from(word);
    if (chars.length > MAX_WORD_CHARS) return [unk];
    const ids: number[] = [];
    let start = 0;
    while (start < chars.length) {
      let end = chars.length;
      let found: number | undefined;
      while (start < end) {
        const piece = (start > 0 ? "##" : "") + chars.slice(start, end).join("");
        found = vocab.get(piece);
        if (found !== undefined) break;
        end -= 1;
      }
      if (found === undefined) return [unk];
      ids.push(found);
      start = end;
    }
    return ids;
  };

  return {
    encode: (text, maxTokens) => {
      const ids = [cls];
      for (const word of basicWords(text)) {
        for (const id of pieces(word)) {
          if (ids.length >= maxTokens - 1) return [...ids, sep];
          ids.push(id);
        }
      }
      return [...ids, sep];
    },
  };
}
