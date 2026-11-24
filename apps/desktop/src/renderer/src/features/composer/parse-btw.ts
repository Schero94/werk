/**
 * Matches `/btw <question>` at the start of a composer message (case-insensitive).
 * Returns the trimmed question, or `null` when the text is a normal message.
 */
export function parseBtw(text: string): string | null {
  const m = /^\/btw(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return null;
  const question = (m[1] ?? '').trim();

  return question.length > 0 ? question : null;
}
