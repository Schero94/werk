/** A name compared loosely: case, and spaces, dots, slashes, dashes and underscores between words, don't count. */
export const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/[\s._/-]+/g, ' ')
    .trim();

/** The one item `query` names: an exact match on any of its names, else the only partial one. */
export function pick<T>(
  items: readonly T[],
  query: string,
  names: (t: T) => (string | undefined)[],
  what: string,
): T {
  const q = norm(query);
  // Only separators: as a substring it would match every item.
  if (!q) throw new Error(`No ${what} matches "${query}".`);
  const matches = (exact: boolean) =>
    items.filter(t =>
      names(t).some(
        n => n !== undefined && (exact ? norm(n) === q : norm(n).includes(q)),
      ),
    );

  const exact = matches(true);
  const found = exact.length > 0 ? exact : matches(false);
  if (found.length === 1) return found[0]!;
  if (found.length === 0) throw new Error(`No ${what} matches "${query}".`);
  const options = found.slice(0, 8).map(t => names(t)[0]);
  throw new Error(
    `"${query}" could be ${options.join(', ')}${found.length > 8 ? ', …' : ''}. Say which.`,
  );
}
