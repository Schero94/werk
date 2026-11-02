/** A piece of a document's text and how many times it counts, e.g. a name weighted above a description. */
export interface SearchField {
  text: string;
  weight?: number;
}

/** Words of a text: split on case and punctuation, lowercased, stemmed, without the commonest words. */
export function searchWords(text: string): string[] {
  return text
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(w => w.length > 1 && !STOP_WORDS.has(w))
    .map(stem);
}

/** Folds plurals into the singular, so "issues" finds "issue". Crude, but cheap. */
function stem(w: string): string {
  if (w.length <= 3) return w;
  if (w.endsWith('ies')) return `${w.slice(0, -3)}y`;
  if (/(ss|x|ch|sh)es$/.test(w)) return w.slice(0, -2);
  if (w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);

  return w;
}

const STOP_WORDS = new Set(
  'a an and are as at be by for from has have in is it its of on or that the this to with you your can use used will'.split(
    ' ',
  ),
);

/**
 * Items ranked by how well they match `query`, with BM25 over the fields `fields` gives for each. Items matching no
 * word are left out; ties keep their input order, so callers can pre-sort by a fallback such as recency.
 */
export function rankBM25<T>(
  query: string,
  items: readonly T[],
  fields: (item: T) => readonly SearchField[],
): T[] {
  const terms = [...new Set(searchWords(query))];
  if (terms.length === 0) return [];
  const docs = items.map(item =>
    fields(item).flatMap(f => {
      const w = searchWords(f.text);

      return Array.from({length: f.weight ?? 1}, () => w).flat();
    }),
  );

  const avg = docs.reduce((n, d) => n + d.length, 0) / Math.max(1, docs.length);
  const df = new Map(
    terms.map(term => [term, docs.filter(d => d.includes(term)).length]),
  );

  const k1 = 1.2;
  const b = 0.75;
  const scored = docs.map((doc, i) => {
    let score = 0;

    for (const term of terms) {
      const tf = doc.filter(w => w === term).length;
      if (tf === 0) continue;
      const n = df.get(term) ?? 0;
      const idf = Math.log(1 + (docs.length - n + 0.5) / (n + 0.5));
      score +=
        (idf * tf * (k1 + 1)) / (tf + k1 * (1 - b + (b * doc.length) / avg));
    }

    return {item: items[i]!, score, i};
  });

  return scored
    .filter(s => s.score > 0)
    .sort((x, y) => y.score - x.score || x.i - y.i)
    .map(s => s.item);
}
