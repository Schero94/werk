/** Text comparison for dedup: case, punctuation and spacing don't make two facts different. */

export const normalize = (s: string): string =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

export const collapse = (s: string): string => s.replace(/\s+/g, ' ').trim();

const wordSet = (s: string) => new Set(normalize(s).split(' ').filter(Boolean));

export const wordCount = (s: string): number => wordSet(s).size;

/** Words too common to say an entry was acted on when the agent writes them. */
const PLAIN = new Set(
  'the and for with that this from into when then than have will what your user agent always never should after before about only each which there their them they these those were been being make made does done also just like prefers wants'.split(
    ' ',
  ),
);

const telling = (s: string) =>
  [...wordSet(s)].filter(w => w.length >= 4 && !PLAIN.has(w));

/**
 * Whether what the agent did and said after an entry was recalled shows it acted on it: it cites the entry's id, or
 * uses half or more of the entry's telling words (at least two). A guess, but a fairer one than "the turn ended".
 */
export function actedOn(
  entry: {id: string; text: string},
  after: string,
): boolean {
  const short = entry.id.replace(/^m_/, '').slice(0, 8);
  if (after.includes(entry.id) || (short.length >= 6 && after.includes(short)))
    return true;
  const own = telling(entry.text);
  if (own.length < 2) return false;
  const said = wordSet(after);
  const hit = own.filter(w => said.has(w)).length;

  return hit >= 2 && hit / own.length >= 0.5;
}

/** Shared words over the larger set's size: 1 for the same words, 0 for none in common. */
export function overlap(a: string, b: string): number {
  const x = wordSet(a);
  const y = wordSet(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared++;

  return shared / Math.max(x.size, y.size);
}
