import {useCallback, useSyncExternalStore} from 'react';

import {host} from '@/lib/host';

/**
 * Every feature behind a flag. In dev builds all are always on. In production all are off until the user turns them on in Settings → Feature flags, so
 * adding an entry here is all it takes to ship something unfinished without showing it.
 */
export const FEATURE_FLAGS: readonly {
  id: string;
  label: string;
  description: string;
}[] = [
  {
    id: 'bots',
    label: 'Bots',
    description:
      'Agents with a name and a job, each in one ongoing conversation, with routines that run on a schedule.',
  },
];

export type FeatureFlagId = (typeof FEATURE_FLAGS)[number]['id'];

/** Where flags were kept before the host kept them; read once to carry them over, then removed. */
const OLD_KEY = 'rokura.featureFlags';

interface Flags {
  /** Ids the user turned on. */
  on: readonly string[];
  /** A dev build: every flag is on. */
  all: boolean;
  /** The host's answer is in; until then `on` is a guess. */
  ready: boolean;
}

/**
 * The flags as the host keeps them, in its settings, so it can hold back what's behind a flag too (e.g. bots' routines
 * don't run with Bots off). Fetched on first use and kept current as settings change.
 */
let flags: Flags = {on: [], all: import.meta.env.DEV, ready: false};
let started = false;
const listeners = new Set<() => void>();

function take(next: {featureFlags: string[]; allFeatureFlags: boolean}) {
  if (
    flags.ready &&
    next.allFeatureFlags === flags.all &&
    next.featureFlags.join('\n') === flags.on.join('\n')
  )
    return;
  flags = {on: next.featureFlags, all: next.allFeatureFlags, ready: true};
  listeners.forEach(l => l());
}

/** Flags turned on before the host kept them, which the host doesn't have yet. */
function carryOver(have: readonly string[]): string[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(OLD_KEY) || '[]');
    localStorage.removeItem(OLD_KEY);

    return Array.isArray(v)
      ? v.filter((x): x is string => typeof x === 'string' && !have.includes(x))
      : [];
  } catch {
    return [];
  }
}

function start() {
  if (started) return;
  started = true;
  // Previews mock the host without settings; their flags stay as the build says.
  if (typeof host.getSettings !== 'function') return;
  host.onSettingsChanged?.(take);
  void host.getSettings().then(s => {
    take(s);
    const old = carryOver(s.featureFlags);
    if (old.length)
      void host
        .updateSettings({featureFlags: [...s.featureFlags, ...old]})
        .then(take);
  });
}

function subscribe(listener: () => void) {
  start();
  listeners.add(listener);

  return () => listeners.delete(listener);
}

const snapshot = () => flags;

function setFlag(id: FeatureFlagId, on: boolean) {
  const next = on
    ? [...new Set([...flags.on, id])]
    : flags.on.filter(x => x !== id);

  // Shown at once; the host's answer follows through the settings push.
  take({featureFlags: next, allFeatureFlags: flags.all});
  void host.updateSettings({featureFlags: next}).then(take);
}

/** Which flags are on, and a way to change one. Flags the registry doesn't know are ignored. */
export function useFeatureFlags() {
  const current = useSyncExternalStore(subscribe, snapshot);

  const enabled = useCallback(
    (id: FeatureFlagId) =>
      FEATURE_FLAGS.some(f => f.id === id) &&
      (current.all || current.on.includes(id)),
    [current],
  );

  return {enabled, set: setFlag, ready: current.ready};
}

export function useFeatureFlag(id: FeatureFlagId): boolean {
  return useFeatureFlags().enabled(id);
}
