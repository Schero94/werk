export type ThemePreference = 'system' | 'light' | 'dark';
export type ColorMode = 'light' | 'dark';

const STORAGE_KEY = 'rokura:theme';
const listeners = new Set<() => void>();
const DEFAULT_PREFERENCE: ThemePreference = 'dark';
let preference: ThemePreference = DEFAULT_PREFERENCE;
let media: MediaQueryList | undefined;
let initialized = false;

export function isThemePreference(value: unknown): value is ThemePreference {
  return value === 'system' || value === 'light' || value === 'dark';
}

function readPreference(): ThemePreference {
  try {
    const value = localStorage.getItem(STORAGE_KEY);

    return isThemePreference(value) ? value : DEFAULT_PREFERENCE;
  } catch {
    return DEFAULT_PREFERENCE;
  }
}

export function getThemePreference(): ThemePreference {
  return preference;
}

export function getColorMode(): ColorMode {
  if (preference !== 'system') return preference;

  return media?.matches ? 'dark' : 'light';
}

/** CSS updates first, then editors and terminals can read the resolved tokens. */
function updateTheme(): void {
  const root = document.documentElement;
  const mode = getColorMode();
  root.dataset.theme = 'n8n';
  root.dataset.colorMode = mode;
  root.classList.toggle('dark', mode === 'dark');
  for (const listener of listeners) listener();
}

export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
}

/** Initialize before React renders. Safe to call from both web entry points. */
export function applyTheme(): void {
  if (!initialized) {
    initialized = true;
    preference = readPreference();
    media = window.matchMedia('(prefers-color-scheme: dark)');
    media.addEventListener('change', () => {
      if (preference === 'system') updateTheme();
    });

    window.addEventListener('storage', event => {
      if (event.key !== STORAGE_KEY && event.key !== null) return;
      preference = readPreference();
      updateTheme();
    });
  }

  updateTheme();
}

export function setThemePreference(value: ThemePreference): void {
  preference = value;

  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Keep the choice for this session when storage is unavailable.
  }

  updateTheme();
}
