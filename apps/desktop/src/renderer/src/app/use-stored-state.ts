import {type SetStateAction, useCallback, useState} from 'react';

/**
 * State kept in localStorage, so a refresh stays where the user was. `valid` checks what's read back;
 * anything it rejects, or can't parse, falls back to `initial`.
 */
export function useStoredState<T>(
  key: string,
  initial: T,
  valid: (value: unknown) => value is T,
): [T, (next: SetStateAction<T>) => void] {
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return initial;
      const parsed: unknown = JSON.parse(raw);

      return valid(parsed) ? parsed : initial;
    } catch {
      return initial;
    }
  });

  const update = useCallback(
    (next: SetStateAction<T>) =>
      setValue(prev => {
        const resolved =
          typeof next === 'function' ? (next as (p: T) => T)(prev) : next;

        if (resolved === initial) localStorage.removeItem(key);
        else localStorage.setItem(key, JSON.stringify(resolved));

        return resolved;
      }),
    [key, initial],
  );

  return [value, update];
}

export const isBoolean = (v: unknown): v is boolean => typeof v === 'boolean';
export const isString = (v: unknown): v is string => typeof v === 'string';
export const isNullableString = (v: unknown): v is string | null =>
  v === null || typeof v === 'string';
export const oneOf =
  <T extends string>(values: readonly T[]) =>
  (v: unknown): v is T =>
    values.includes(v as T);
