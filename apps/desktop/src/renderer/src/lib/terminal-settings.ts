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
  /** Enable OpenType coding ligatures (e.g. =>, !==) when the chosen font supports them. */
  ligatures: boolean;
  cursorStyle: TerminalCursorStyle;
  cursorBlink: boolean;
  macOptionIsMeta: boolean;
  scrollback: number;
}

export const DEFAULT_TERMINAL_SETTINGS: TerminalSettings = {
  fontFamily: '',
  fontSize: null,
  lineHeight: null,
  ligatures: true,
  cursorStyle: 'block',
  cursorBlink: true,
  macOptionIsMeta: true,
  scrollback: 10_000,
};

const STORAGE_KEY = 'rokura:terminal-settings';
const listeners = new Set<() => void>();

/** Bundled Nerd Font Symbols Only fallback (PUA-scoped) so prompt icons render without installing a Nerd Font. */
export const NERD_FONT_FALLBACK = '"Symbols Nerd Font Mono"';

export function isTerminalCursorStyle(
  value: unknown,
): value is TerminalCursorStyle {
  return value === 'bar' || value === 'block' || value === 'underline';
}

/** Inserts the bundled Nerd Font symbols fallback right before any generic `monospace` family. */
function appendNerdFontFallback(stack: string): string {
  const parts = stack
    .split(',')
    .map(p => p.trim())
    .filter(Boolean);

  if (
    parts.some(
      p =>
        p.replace(/^['"]|['"]$/g, '').toLowerCase() ===
        'symbols nerd font mono',
    )
  ) {
    return parts.join(', ');
  }

  const monoIdx = parts.findIndex(p => p.toLowerCase() === 'monospace');

  if (monoIdx === -1) {
    return [...parts, NERD_FONT_FALLBACK].join(', ');
  }

  return [
    ...parts.slice(0, monoIdx),
    NERD_FONT_FALLBACK,
    ...parts.slice(monoIdx),
  ].join(', ');
}

/** Formats a user-selected font family with the theme's fallback stack and bundled Nerd Font symbols. */
export function resolveTerminalFontFamily(
  customFont: string,
  fallback: string,
): string {
  const trimmed = customFont.trim();
  if (!trimmed) return appendNerdFontFallback(fallback);

  const alreadyQuoted =
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")));

  if (trimmed.includes(',') || alreadyQuoted) {
    return appendNerdFontFallback(`${trimmed}, ${fallback}`);
  }

  const escaped = trimmed.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

  return appendNerdFontFallback(`"${escaped}", ${fallback}`);
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

export function normalizeTerminalSettings(
  raw: Record<string, unknown>,
): TerminalSettings {
  const fontFamily =
    typeof raw.fontFamily === 'string'
      ? raw.fontFamily.trim().slice(0, 300)
      : DEFAULT_TERMINAL_SETTINGS.fontFamily;

  const fontSize =
    typeof raw.fontSize === 'number' && Number.isFinite(raw.fontSize)
      ? Math.round(clamp(raw.fontSize, 10, 24))
      : null;

  const lineHeight =
    typeof raw.lineHeight === 'number' && Number.isFinite(raw.lineHeight)
      ? Math.round(clamp(raw.lineHeight, 1.0, 2.2) * 100) / 100
      : null;

  const ligatures =
    typeof raw.ligatures === 'boolean'
      ? raw.ligatures
      : DEFAULT_TERMINAL_SETTINGS.ligatures;

  const cursorStyle = isTerminalCursorStyle(raw.cursorStyle)
    ? raw.cursorStyle
    : DEFAULT_TERMINAL_SETTINGS.cursorStyle;

  const cursorBlink =
    typeof raw.cursorBlink === 'boolean'
      ? raw.cursorBlink
      : DEFAULT_TERMINAL_SETTINGS.cursorBlink;

  const macOptionIsMeta =
    typeof raw.macOptionIsMeta === 'boolean'
      ? raw.macOptionIsMeta
      : DEFAULT_TERMINAL_SETTINGS.macOptionIsMeta;

  const scrollback =
    typeof raw.scrollback === 'number' && Number.isFinite(raw.scrollback)
      ? Math.round(clamp(raw.scrollback, 500, 100_000))
      : DEFAULT_TERMINAL_SETTINGS.scrollback;

  return {
    fontFamily,
    fontSize,
    lineHeight,
    ligatures,
    cursorStyle,
    cursorBlink,
    macOptionIsMeta,
    scrollback,
  };
}

function parse(raw: string | null): TerminalSettings {
  if (!raw) return DEFAULT_TERMINAL_SETTINGS;

  try {
    const obj = JSON.parse(raw) as Record<string, unknown>;
    if (!obj || typeof obj !== 'object') return DEFAULT_TERMINAL_SETTINGS;

    return normalizeTerminalSettings(obj);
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
let storageFailed = false;

export function getTerminalSettings(): TerminalSettings {
  if (storageFailed) return cached;
  const raw = readRaw();

  if (raw !== cachedRaw) {
    cachedRaw = raw;
    cached = parse(raw);
  }

  return cached;
}

function commit(next: TerminalSettings): void {
  const normalized = normalizeTerminalSettings(
    next as unknown as Record<string, unknown>,
  );

  const serialized = JSON.stringify(normalized);
  cached = normalized;

  try {
    localStorage.setItem(STORAGE_KEY, serialized);
    cachedRaw = serialized;
    storageFailed = false;
  } catch {
    // Keep the choice for this session when storage is unavailable.
    storageFailed = true;
  }

  for (const listener of listeners) listener();
}

export function setTerminalSettings(patch: Partial<TerminalSettings>): void {
  commit({...getTerminalSettings(), ...patch});
}

export function resetTerminalSettings(): void {
  cached = DEFAULT_TERMINAL_SETTINGS;

  try {
    localStorage.removeItem(STORAGE_KEY);
    cachedRaw = null;
    storageFailed = false;
  } catch {
    storageFailed = true;
  }

  for (const listener of listeners) listener();
}

export function isDefaultTerminalSettings(s: TerminalSettings): boolean {
  return (
    s.fontFamily === DEFAULT_TERMINAL_SETTINGS.fontFamily &&
    s.fontSize === DEFAULT_TERMINAL_SETTINGS.fontSize &&
    s.lineHeight === DEFAULT_TERMINAL_SETTINGS.lineHeight &&
    s.ligatures === DEFAULT_TERMINAL_SETTINGS.ligatures &&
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
      storageFailed = false;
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
