import type {ConflictState} from '@shared/types';
import {useCallback, useEffect, useRef, useState} from 'react';

interface Place {
  projectId: string;
  worktreeId: string | null;
}

/** Electron prefixes errors thrown in main; the message after it is the one meant for the user. */
const cleanError = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

export interface ConflictsApi {
  state: ConflictState | null;
  /** Conflicted files across the place's checkouts. */
  count: number;
  /** A merge or rebase is waiting to be finished, or files conflict. */
  active: boolean;
  busy: boolean;
  error: string | null;
  reload: () => Promise<void>;
  /** Runs a change in main that answers with the new state; its error is kept to show. */
  act: (fn: (place: Place) => Promise<ConflictState>) => Promise<boolean>;
}

/**
 * The conflicts in the checkout a place works in. Read when the place changes, when `signal` does (e.g. a turn
 * finished, a branch action ran), and when the window comes back into focus, since git may have run outside the app.
 */
export function useConflicts(
  place: Place | null,
  signal: unknown,
): ConflictsApi {
  const [state, setState] = useState<ConflictState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = place ? `${place.projectId}:${place.worktreeId ?? ''}` : null;
  const latest = useRef(0);
  const placeRef = useRef(place);
  placeRef.current = place;

  const reload = useCallback(async () => {
    const p = placeRef.current;
    const id = ++latest.current;
    if (!p) {
      setState(null);
      return;
    }
    const next = await window.rokura.getConflicts(p).catch(() => null);
    // Only the newest read lands, or an old answer overwrites a new one.
    if (id === latest.current) setState(next);
  }, []);

  // oxlint-disable-next-line react-hooks/exhaustive-deps -- the place's key and `signal` are what say to read again.
  useEffect(() => {
    setError(null);
    void reload();
  }, [key, signal, reload]);

  useEffect(() => {
    const onFocus = () => void reload();
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [reload]);

  const act = useCallback(
    async (fn: (place: Place) => Promise<ConflictState>) => {
      const p = placeRef.current;
      if (!p) return false;
      setBusy(true);
      setError(null);
      try {
        const next = await fn(p);
        ++latest.current;
        setState(next);
        return true;
      } catch (err) {
        setError(cleanError(err));
        await reload();
        return false;
      } finally {
        setBusy(false);
      }
    },
    [reload],
  );

  const count = state?.checkouts.reduce((n, c) => n + c.files.length, 0) ?? 0;
  return {
    state,
    count,
    active: (state?.checkouts.length ?? 0) > 0,
    busy,
    error,
    reload,
    act,
  };
}
