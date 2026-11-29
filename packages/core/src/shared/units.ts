/** A day, in milliseconds. */
export const DAY_MS = 24 * 60 * 60_000;

/** Characters per token, roughly: errs toward more tokens, so a context window isn't overrun. */
export const CHARS_PER_TOKEN = 3.5;

/** Tokens in this many characters, roughly; errs high. */
export function estimateTokens(chars: number): number {
  return Math.ceil(chars / CHARS_PER_TOKEN);
}

/** `count` and the noun for it: "1 entry", "3 entries". The plural is `singular` with an s unless given. */
export function plural(
  count: number,
  singular: string,
  pluralForm = `${singular}s`,
): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}
