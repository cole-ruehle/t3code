const PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["Slack token", /\bxox[abposr]-[A-Za-z0-9-]{10,}/],
  ["Slack app token", /\bxapp-\d-[A-Za-z0-9-]{10,}/],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ["API key", /\bsk-[A-Za-z0-9_-]{20,}/],
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ["JSON web token", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
];

const LINK = /\bhttps?:\/\/\S+/g;
const TOKEN = /[A-Za-z0-9+_=-]{32,}/g;
// Full SHA-1 and SHA-256 digests are commit ids and checksums people quote, not credentials.
const DIGEST_LENGTHS = new Set([40, 64]);

const entropy = (token: string) => {
  const counts = new Map<string, number>();
  for (const char of token) counts.set(char, (counts.get(char) ?? 0) + 1);
  let bits = 0;
  for (const count of counts.values()) {
    const p = count / token.length;
    bits -= p * Math.log2(p);
  }
  return bits;
};

const looksRandom = (token: string) => {
  if (/^[0-9a-f]+$/i.test(token)) return !DIGEST_LENGTHS.has(token.length);
  return /[a-z]/.test(token) && /[A-Z]/.test(token) && /[0-9]/.test(token) && entropy(token) >= 4.2;
};

/** What kind of credential the text seems to hold, or undefined when it looks clean. */
export function findSecret(text: string): string | undefined {
  for (const [kind, pattern] of PATTERNS) if (pattern.test(text)) return kind;
  // Links carry long ids (documents, permalinks) that read as random; only their known
  // prefixes above count.
  for (const token of text.replace(LINK, " ").match(TOKEN) ?? [])
    if (looksRandom(token)) return "random-looking token";
  return undefined;
}

const REDACTED = "[redacted]";
const PRIVATE_KEY_BLOCK =
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g;

/** The text with every credential-shaped value replaced, for sources saved whole. */
export function redactSecrets(text: string): string {
  let redacted = text.replace(PRIVATE_KEY_BLOCK, REDACTED);
  for (const [, pattern] of PATTERNS) {
    redacted = redacted.replace(new RegExp(pattern.source, "g"), REDACTED);
  }
  return redacted
    .split(/(\bhttps?:\/\/\S+)/)
    .map((part, index) =>
      index % 2 === 1
        ? part
        : part.replace(TOKEN, (token) => (looksRandom(token) ? REDACTED : token)),
    )
    .join("");
}
