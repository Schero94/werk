/** What a right panel shortcut asks for: show or hide the panel, search the files, or bring a tab to the front. */
export type PanelShortcut = 'toggle' | 'search' | 'files' | 'changes' | 'ports';

/** Where a focused element keeps its keys: a terminal's are the shell's (Ctrl+L clears it). */
const OWN_KEYS = '.xterm';

/**
 * The right panel's shortcuts: Cmd+L shows or hides it, Cmd+Shift+E the files, Cmd+Shift+F a search in them,
 * Ctrl+Shift+G (macOS) source control and Cmd+Shift+I (macOS) ports. Cmd+Shift+G is find's, so source control takes
 * the editor's Ctrl chord on macOS and has none elsewhere; Ctrl+Shift+I is Chromium's dev tools off macOS.
 */
export function panelShortcut(
  e: Pick<
    KeyboardEvent,
    'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'target'
  >,
  mac: boolean,
): PanelShortcut | null {
  if (e.altKey) return null;
  const target = e.target as {closest?: (s: string) => unknown} | null;
  if (typeof target?.closest === 'function' && target.closest(OWN_KEYS))
    return null;
  const key = e.key.toLowerCase();
  if (mac && e.ctrlKey && !e.metaKey && e.shiftKey && key === 'g')
    return 'changes';
  const mod = mac ? e.metaKey : e.ctrlKey;
  const other = mac ? e.ctrlKey : e.metaKey;
  if (!mod || other) return null;
  if (!e.shiftKey) return key === 'l' ? 'toggle' : null;
  if (key === 'e') return 'files';
  if (key === 'f') return 'search';
  if (key === 'i' && mac) return 'ports';

  return null;
}

/** The shortcut's label for a tooltip, or undefined when it has none on this platform. */
export function panelShortcutLabel(
  shortcut: PanelShortcut,
  mac: boolean,
): string | undefined {
  const labels: Record<PanelShortcut, [string, string | undefined]> = {
    toggle: ['⌘L', 'Ctrl+L'],
    search: ['⇧⌘F', 'Ctrl+Shift+F'],
    files: ['⇧⌘E', 'Ctrl+Shift+E'],
    changes: ['⌃⇧G', undefined],
    ports: ['⇧⌘I', undefined],
  };

  return labels[shortcut][mac ? 0 : 1];
}
