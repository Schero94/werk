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

/** Mouse Back and Forward side buttons on press or release; null for every other button or mouse event. */
export function windowMouseNav(input: MouseInput): NavDirection | null {
  if (input.type !== 'mouseDown' && input.type !== 'mouseUp') return null;
  if (input.button === 'back') return 'back';
  if (input.button === 'forward') return 'forward';

  return null;
}

/** Windows AppCommand names for browser Back and Forward; null for every other command. */
export function appCommandNav(command: string): NavDirection | null {
  if (command === 'browser-backward') return 'back';
  if (command === 'browser-forward') return 'forward';

  return null;
}
