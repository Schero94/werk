import {useCallback, useSyncExternalStore} from 'react';

/**
 * Every feature behind a flag. In dev builds all are always on. In production all are off until the user turns them on in Settings → Feature flags, so
 * adding an entry here is all it takes to ship something unfinished without showing it.
 */
export const FEATURE_FLAGS = [
  {
    id: 'factory',
    label: 'Factory',
    description:
      'Give a project a goal and Factory takes it from spec to merge, each piece in its own worktree. Adds Factory to the rail and the command palette.',
  },
] as const;

export type FeatureFlagId = (typeof FEATURE_FLAGS)[number]['id'];

const KEY = 'rokura.featureFlags';
const listeners = new Set<() => void>();

/** The ids the user turned on, as stored; a snapshot is the raw string so it stays stable between reads. */
function read(): string {
  try {
    return localStorage.getItem(KEY) ?? '';
  } catch {
    return '';
  }
}

function parse(raw: string): ReadonlySet<string> {
  try {
    const v: unknown = JSON.parse(raw || '[]');

    return new Set(
      Array.isArray(v) ? v.filter(x => typeof x === 'string') : [],
    );
  } catch {
    return new Set();
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener('storage', listener);

  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

function setFlag(id: FeatureFlagId, on: boolean) {
  const next = new Set(parse(read()));
  if (on) next.add(id);
  else next.delete(id);

  if (next.size) localStorage.setItem(KEY, JSON.stringify([...next]));
  else localStorage.removeItem(KEY);

  listeners.forEach(l => l());
}

/** Which flags are on, and a way to change one. Flags the registry doesn't know are ignored. */
export function useFeatureFlags() {
  const raw = useSyncExternalStore(subscribe, read);
  const on = parse(raw);

  const enabled = useCallback(
    (id: FeatureFlagId) =>
      FEATURE_FLAGS.some(f => f.id === id) &&
      (import.meta.env.DEV || on.has(id)),
    // `raw` is what `on` is parsed from.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [raw],
  );

  return {enabled, set: setFlag};
}

export function useFeatureFlag(id: FeatureFlagId): boolean {
  return useFeatureFlags().enabled(id);
}
