/** Whether a key press is Cmd+P (Ctrl+P elsewhere), the quick-open shortcut. */
export function isQuickOpenShortcut(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  mac: boolean,
): boolean {
  const mod = mac ? e.metaKey : e.ctrlKey;
  const other = mac ? e.ctrlKey : e.metaKey;

  return (
    mod && !other && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'p'
  );
}

/** A path as a file name and the folder it's in. */
export function splitPath(path: string): {name: string; dir: string} {
  const cut = path.lastIndexOf('/');

  return cut < 0
    ? {name: path, dir: ''}
    : {name: path.slice(cut + 1), dir: path.slice(0, cut)};
}

const MAX_ROWS = 100;

/** The rows to show: the recently opened files when nothing is typed (newest first), else the search's matches. */
export function quickOpenRows(
  term: string,
  recent: readonly string[],
  matches: readonly string[],
): {path: string; recent: boolean}[] {
  const paths = term ? matches : [...recent].reverse();

  return [...new Set(paths)]
    .slice(0, MAX_ROWS)
    .map(path => ({path, recent: !term}));
}
