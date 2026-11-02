/** Text comparison for dedup: case, punctuation and spacing don't make two facts different. */

export const normalize = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

const wordSet = (s: string) => new Set(normalize(s).split(' ').filter(Boolean));

export const wordCount = (s: string): number => wordSet(s).size;

/** Shared words over the larger set's size: 1 for the same words, 0 for none in common. */
export function overlap(a: string, b: string): number {
  const x = wordSet(a);
  const y = wordSet(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;

  return shared / Math.max(x.size, y.size);
}
