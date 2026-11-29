import type {ChecksView} from '@n8n-loop/protocol/host-api/checks';
import type {Place} from '@n8n-loop/protocol/host-api/inputs';
import {useCallback, useEffect, useRef, useState} from 'react';

import {host} from '@/lib/host';

import {saveChecks, savedChecks} from './checks-pure';

/** Electron prefixes errors thrown in main; the message after it is the one meant for the user. */
const cleanError = (err: unknown) =>
  (err instanceof Error ? err.message : String(err)).replace(
    /^Error invoking remote method '[^']+': (Error: )?/,
    '',
  );

/** How often the tab polls its pull request and checks while it's in front. */
const POLL_MS = 15_000;

const checkoutOf = (place: Place) =>
  `${place.projectId}:${place.worktreeId ?? ''}:${place.placement ?? ''}`;

export interface ChecksApi {
  view: ChecksView | null;
  /** Why the last read failed, while there's no view to show; it's tried again on the next poll. */
  loadError: string | null;
  busy: boolean;
  error: string | null;
  reload: () => Promise<void>;
  /** Runs a change in main that answers with the refreshed view; its error is kept to show. */
  act: (fn: (place: Place) => Promise<ChecksView>) => Promise<boolean>;
}

/**
 * The checkout's pull request, checks and review threads. Read when the place changes or the tab comes to front, kept
 * fresh by polling while it stays in front, and on the window regaining focus.
 */
export function useChecks(place: Place | null, active: boolean): ChecksApi {
  const key = place ? checkoutOf(place) : null;
  const [entry, setEntry] = useState<{
    key: string | null;
    view: ChecksView | null;
  }>(() => ({key, view: savedChecks(key)}));

  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Derive synchronously so switching checkouts never flashes the previous checkout's view for a frame.
  const view = entry.key === key ? entry.view : savedChecks(key);

  const latest = useRef(0);
  const placeRef = useRef(place);
  placeRef.current = place;

  const reload = useCallback(async () => {
    const p = placeRef.current;
    const id = ++latest.current;

    if (!p) {
      setEntry({key: null, view: null});

      return;
    }

    const pKey = checkoutOf(p);

    try {
      const next = await host.getChecks(p);
      saveChecks(pKey, next);
      if (id !== latest.current) return;
      setEntry({key: pKey, view: next});
      setLoadError(null);
    } catch (err) {
      if (id === latest.current) setLoadError(cleanError(err));
    }
  }, []);

  useEffect(() => {
    setLoadError(null);
  }, [key]);

  useEffect(() => {
    setError(null);
    if (active) void reload();
  }, [key, active, reload]);

  useEffect(() => {
    if (!active) return undefined;
    const id = setInterval(() => void reload(), POLL_MS);

    return () => clearInterval(id);
  }, [active, reload]);

  useEffect(() => {
    if (!active) return undefined;
    const onFocus = () => void reload();
    window.addEventListener('focus', onFocus);

    return () => window.removeEventListener('focus', onFocus);
  }, [active, reload]);

  const act = useCallback(async (fn: (place: Place) => Promise<ChecksView>) => {
    const p = placeRef.current;
    if (!p) return false;
    setBusy(true);
    setError(null);

    try {
      const next = await fn(p);
      const pKey = checkoutOf(p);
      saveChecks(pKey, next);
      // Another checkout opened meanwhile: its own view stands.
      if (placeRef.current !== p) return true;
      ++latest.current;
      setEntry({key: pKey, view: next});

      return true;
    } catch (err) {
      setError(cleanError(err));

      return false;
    } finally {
      setBusy(false);
    }
  }, []);

  return {view, loadError, busy, error, reload, act};
}
