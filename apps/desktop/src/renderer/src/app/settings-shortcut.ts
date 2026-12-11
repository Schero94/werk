/**
 * Whether a key press is Cmd+, (Ctrl+, elsewhere), the Settings shortcut. Matches the character typed, not the
 * physical key, so it follows the keyboard layout as the desktop app's does.
 */
export function isSettingsShortcut(
  e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
  mac: boolean,
): boolean {
  const mod = mac ? e.metaKey : e.ctrlKey;
  const other = mac ? e.ctrlKey : e.metaKey;

  return mod && !other && !e.altKey && !e.shiftKey && e.key === ',';
}
