import MiniSearch from 'minisearch';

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
 * Items ranked by how well they match `query`, with MiniSearch's BM25 over the fields `fields` gives for each; a
 * field's weight boosts its score. The last query word also matches as a prefix ("lin" finds "linear") and longer
 * words tolerate a typo. Items matching no word are left out; ties keep their input order, so callers can pre-sort by
 * a fallback such as recency.
 */
export function rankBM25<T>(
  query: string,
  items: readonly T[],
  fields: (item: T) => readonly SearchField[],
): T[] {
  const terms = [...new Set(searchWords(query))];
  if (terms.length === 0 || items.length === 0) return [];

  const perItem = items.map(fields);
  const names = Array.from(
    {length: Math.max(...perItem.map(f => f.length))},
    (_, i) => `f${i}`,
  );

  const boost: Record<string, number> = {};
  for (const fs of perItem)
    fs.forEach((f, i) => {
      boost[`f${i}`] = Math.max(boost[`f${i}`] ?? 1, f.weight ?? 1);
    });

  const index = new MiniSearch<Record<string, string | number>>({
    fields: names,
    tokenize: searchWords,
    processTerm: term => term,
  });

  index.addAll(
    perItem.map((fs, id) => ({
      id,
      ...Object.fromEntries(fs.map((f, i) => [`f${i}`, f.text])),
    })),
  );

  const last = terms.at(-1);
  const hits = index.search(query, {
    boost,
    prefix: term => term === last && term.length >= 2,
    fuzzy: term => (term.length >= 5 ? 1 : false),
  });

  return hits
    .map(h => ({i: h.id as number, score: h.score}))
    .sort((x, y) => y.score - x.score || x.i - y.i)
    .map(h => items[h.i]!);
}
