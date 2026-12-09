import {useSyncExternalStore} from 'react';

export type TerminalCursorStyle = 'bar' | 'block' | 'underline';

/** Device-local appearance and behavior settings for embedded xterm terminals. */
export interface TerminalSettings {
  /** Custom font family (e.g. a Nerd Font); empty string follows the active theme. */
  fontFamily: string;
  /** Font size in px; null follows the active theme. */
  fontSize: number | null;
  /** Line height multiplier (e.g. 1.5); null follows the active theme. */
  lineHeight: number | null;
  cursorStyle: TerminalCursorStyle;
  cursorBlink: boolean;
  macOptionIsMeta: boolean;
  scrollback: number;
}

export const DEFAULT_TERMINAL_SETTINGS: TerminalSettings = {
  fontFamily: '',
  fontSize: null,
  lineHeight: null,
  cursorStyle: 'block',
  cursorBlink: true,
  macOptionIsMeta: true,
  scrollback: 10_000,
};

const STORAGE_KEY = 'rokura:terminal-settings';
const listeners = new Set<() => void>();

export function isTerminalCursorStyle(
  value: unknown,
): value is TerminalCursorStyle {
  return value === 'bar' || value === 'block' || value === 'underline';
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

function parse(raw: string | null): TerminalSettings {
  if (!raw) return DEFAULT_TERMINAL_SETTINGS;

  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== 'object') return DEFAULT_TERMINAL_SETTINGS;

    const fontFamily =
      typeof obj.fontFamily === 'string'
        ? obj.fontFamily.slice(0, 300)
        : DEFAULT_TERMINAL_SETTINGS.fontFamily;

    const fontSize =
      typeof obj.fontSize === 'number' && Number.isFinite(obj.fontSize)
        ? Math.round(clamp(obj.fontSize, 10, 24))
        : null;

    const lineHeight =
      typeof obj.lineHeight === 'number' && Number.isFinite(obj.lineHeight)
        ? Math.round(clamp(obj.lineHeight, 1.0, 2.2) * 100) / 100
        : null;

    const cursorStyle = isTerminalCursorStyle(obj.cursorStyle)
      ? obj.cursorStyle
      : DEFAULT_TERMINAL_SETTINGS.cursorStyle;

    const cursorBlink =
      typeof obj.cursorBlink === 'boolean'
        ? obj.cursorBlink
        : DEFAULT_TERMINAL_SETTINGS.cursorBlink;

    const macOptionIsMeta =
      typeof obj.macOptionIsMeta === 'boolean'
        ? obj.macOptionIsMeta
        : DEFAULT_TERMINAL_SETTINGS.macOptionIsMeta;

    const scrollback =
      typeof obj.scrollback === 'number' && Number.isFinite(obj.scrollback)
        ? Math.round(clamp(obj.scrollback, 500, 100_000))
        : DEFAULT_TERMINAL_SETTINGS.scrollback;

    return {
      fontFamily,
      fontSize,
      lineHeight,
      cursorStyle,
      cursorBlink,
      macOptionIsMeta,
      scrollback,
    };
  } catch {
    return DEFAULT_TERMINAL_SETTINGS;
  }
}

function readRaw(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

let cachedRaw: string | null | undefined;
let cached: TerminalSettings = DEFAULT_TERMINAL_SETTINGS;

export function getTerminalSettings(): TerminalSettings {
  const raw = readRaw();

  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parse(raw);
  }

  return cached;
}

function commit(next: TerminalSettings): void {
  const serialized = JSON.stringify(next);
  cachedRaw = serialized;
  cached = next;

  try {
    localStorage.setItem(STORAGE_KEY, serialized);
  } catch {
    // Keep the choice for this session when storage is unavailable.
  }

  for (const listener of listeners) listener();
}

export function setTerminalSettings(patch: Partial<TerminalSettings>): void {
  commit({...getTerminalSettings(), ...patch});
}

export function resetTerminalSettings(): void {
  cachedRaw = null;
  cached = DEFAULT_TERMINAL_SETTINGS;

  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }

  for (const listener of listeners) listener();
}

export function isDefaultTerminalSettings(s: TerminalSettings): boolean {
  return (
    s.fontFamily === DEFAULT_TERMINAL_SETTINGS.fontFamily &&
    s.fontSize === DEFAULT_TERMINAL_SETTINGS.fontSize &&
    s.lineHeight === DEFAULT_TERMINAL_SETTINGS.lineHeight &&
    s.cursorStyle === DEFAULT_TERMINAL_SETTINGS.cursorStyle &&
    s.cursorBlink === DEFAULT_TERMINAL_SETTINGS.cursorBlink &&
    s.macOptionIsMeta === DEFAULT_TERMINAL_SETTINGS.macOptionIsMeta &&
    s.scrollback === DEFAULT_TERMINAL_SETTINGS.scrollback
  );
}

export function subscribeTerminalSettings(listener: () => void): () => void {
  listeners.add(listener);

  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || !event.key) {
      cachedRaw = undefined;
      listener();
    }
  };

  window.addEventListener('storage', onStorage);

  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

export function useTerminalSettings(): TerminalSettings {
  return useSyncExternalStore(subscribeTerminalSettings, getTerminalSettings);
}
