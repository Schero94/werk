import {type SetStateAction, useCallback, useState} from 'react';

/** How many threads' lists are kept; the oldest kept drop out first. */
const MAX_KEYS = 100;

type ByKey<T> = ReadonlyMap<string, T[]>;

function read<T>(key: string, valid: (v: unknown) => v is T): ByKey<T> {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return new Map();
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return new Map();

    return new Map(
      Object.entries(parsed).flatMap(([k, list]) =>
        Array.isArray(list) ? [[k, list.filter(valid)] as const] : [],
      ),
    );
  } catch {
    return new Map();
  }
}

function write<T>(key: string, map: ByKey<T>) {
  const kept = [...map].filter(([, list]) => list.length > 0).slice(-MAX_KEYS);
  if (kept.length === 0) localStorage.removeItem(key);
  else localStorage.setItem(key, JSON.stringify(Object.fromEntries(kept)));
}

/**
 * Lists kept per thread (or per new thread's page) in localStorage, like useState over a map, so a refresh or a
 * restart finds a thread's tabs as they were. `valid` checks each item read back; anything it rejects is dropped.
 */
export function useKeptByKey<T>(
  key: string,
  valid: (v: unknown) => v is T,
): [ByKey<T>, (next: SetStateAction<ByKey<T>>) => void] {
  const [map, setMap] = useState<ByKey<T>>(() => read(key, valid));

  const update = useCallback(
    (next: SetStateAction<ByKey<T>>) =>
      setMap(prev => {
        const resolved = typeof next === 'function' ? next(prev) : next;
        if (resolved !== prev) write(key, resolved);

        return resolved;
      }),
    [key],
  );

  return [map, update];
}

/** Whether `v` is an object with a string `kind` of `kind` and a string `id`, the shape every kept tab has. */
export const isTabOf =
  (kind: string) =>
  (v: unknown): boolean =>
    typeof v === 'object' &&
    v !== null &&
    (v as {kind?: unknown}).kind === kind &&
    typeof (v as {id?: unknown}).id === 'string';
