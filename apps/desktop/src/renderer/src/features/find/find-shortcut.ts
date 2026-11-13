/** Where a focused element keeps its keys: a terminal's are the shell's. Code editors use the app's find. */
const OWN_KEYS = '.xterm';

/** What a key press in the app window asks of find, or null when it's not find's to take. */
export function findShortcut(
  e: Pick<
    KeyboardEvent,
    'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'target'
  >,
  mac: boolean,
): 'open' | 'next' | 'previous' | null {
  const mod = mac ? e.metaKey : e.ctrlKey;
  const other = mac ? e.ctrlKey : e.metaKey;
  if (!mod || other || e.altKey) return null;
  const target = e.target as {closest?: (s: string) => unknown} | null;
  if (typeof target?.closest === 'function' && target.closest(OWN_KEYS))
    return null;
  const key = e.key.toLowerCase();
  if (key === 'f' && !e.shiftKey) return 'open';
  if (key === 'g') return e.shiftKey ? 'previous' : 'next';

  return null;
}
