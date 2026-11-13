/** Where a focused element keeps its own find: Monaco has its own Cmd+F, and a terminal's keys are the shell's. */
const OWN_FIND = '.monaco-editor, .xterm';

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
  if (typeof target?.closest === 'function' && target.closest(OWN_FIND))
    return null;
  const key = e.key.toLowerCase();
  if (key === 'f' && !e.shiftKey) return 'open';
  if (key === 'g') return e.shiftKey ? 'previous' : 'next';

  return null;
}
