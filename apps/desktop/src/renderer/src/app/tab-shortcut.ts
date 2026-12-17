import type {TabKeyAction} from '@n8n-loop/protocol/host-api/ipc';

/**
 * Tab and workspace switching shortcuts (Slack / Discord style):
 * - Ctrl+Tab / Ctrl+Shift+Tab: next / previous tab
 * - Cmd+Shift+[ / Cmd+Shift+] on macOS (Ctrl+Shift+[ / ] elsewhere): previous / next tab
 * - Cmd+1…9 (Ctrl+1…9 elsewhere): jump to workspace 1…9 in the rail
 */
export function tabShortcut(
  e: Pick<
    KeyboardEvent,
    'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'
  >,
  mac: boolean,
): TabKeyAction | null {
  if (e.altKey) return null;

  if (e.ctrlKey && !e.metaKey && e.key === 'Tab') {
    return {kind: 'cycle', step: e.shiftKey ? -1 : 1};
  }

  const mod = mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod) return null;

  if (e.shiftKey) {
    if (e.code === 'BracketLeft' || e.key === '[' || e.key === '{') {
      return {kind: 'cycle', step: -1};
    }

    if (e.code === 'BracketRight' || e.key === ']' || e.key === '}') {
      return {kind: 'cycle', step: 1};
    }

    return null;
  }

  const digit = /^Digit([1-9])$/.exec(e.code)?.[1];
  if (!digit) return null;

  return {kind: 'workspace', index: Number(digit)};
}
