import type {TabKeyAction} from '@n8n-loop/protocol/host-api/ipc';

import type {KeyInput} from './find-keys';

export type WindowKeyPush = 'closeKey' | 'newKey' | 'newTabKey' | 'settingsKey';
type NavDirection = 'back' | 'forward';

/** Mouse event fields `before-mouse-event` delivers (`button` includes `'back'` and `'forward'` at runtime). */
interface MouseInput {
  type: string;
  button?: string;
}

/** The Cmd+ (Ctrl+ elsewhere) keys main takes from any frame of the window, and the push each sends the page. */
const WINDOW_KEYS: Partial<Record<string, WindowKeyPush>> = {
  w: 'closeKey',
  n: 'newKey',
  t: 'newTabKey',
  ',': 'settingsKey',
};

/** Cmd+W, Cmd+N, Cmd+T and Cmd+, on macOS (Ctrl elsewhere), with no other modifier; null for any other key. */
export function windowKeyPush(
  input: KeyInput,
  platform: string,
): WindowKeyPush | null {
  const mod = platform === 'darwin' ? input.meta : input.control;
  const other = platform === 'darwin' ? input.control : input.meta;
  if (input.type !== 'keyDown' || !mod || other || input.alt || input.shift)
    return null;

  return WINDOW_KEYS[input.key.toLowerCase()] ?? null;
}

/**
 * Tab and workspace switching shortcuts (Slack / Discord style) taken from any frame of the window:
 * - Ctrl+Tab / Ctrl+Shift+Tab: next / previous tab
 * - Cmd+Shift+[ / Cmd+Shift+] on macOS (Ctrl+Shift+[ / ] elsewhere): previous / next tab
 * - Cmd+1…9 (Ctrl+1…9 elsewhere): jump to workspace 1…9 in the rail
 */
export function windowTabKey(
  input: KeyInput,
  platform: string,
): TabKeyAction | null {
  if (input.type !== 'keyDown' || input.alt) return null;

  if (input.control && !input.meta && input.key === 'Tab') {
    return {kind: 'cycle', step: input.shift ? -1 : 1};
  }

  const mod = platform === 'darwin' ? input.meta : input.control;
  const other = platform === 'darwin' ? input.control : input.meta;
  if (!mod || other) return null;

  if (input.shift) {
    if (
      input.code === 'BracketLeft' ||
      input.key === '[' ||
      input.key === '{'
    ) {
      return {kind: 'cycle', step: -1};
    }

    if (
      input.code === 'BracketRight' ||
      input.key === ']' ||
      input.key === '}'
    ) {
      return {kind: 'cycle', step: 1};
    }

    return null;
  }

  const digit =
    /^Digit([1-9])$/.exec(input.code ?? '')?.[1] ??
    /^([1-9])$/.exec(input.key)?.[1];

  if (!digit) return null;

  return {kind: 'workspace', index: Number(digit)};
}

/** Mouse Back and Forward side buttons on press or release; null for every other button or mouse event. */
export function windowMouseNav(input: MouseInput): NavDirection | null {
  if (input.type !== 'mouseDown' && input.type !== 'mouseUp') return null;
  if (input.button === 'back') return 'back';
  if (input.button === 'forward') return 'forward';

  return null;
}
