import type {Placement} from '@n8n-loop/protocol/host-api/types';
import {useCallback, useSyncExternalStore} from 'react';

/**
 * Which machine each project shows in the sidebar, this computer's places or Cloud's, and whether it has a Cloud to
 * switch to. Shared by the project's row, where the switch is, and its places below, which know whether Cloud exists.
 * The side is remembered per project.
 */
const sides = new Map<string, Placement>();
const switchable = new Map<string, boolean>();
// Listeners per project, so one project's change doesn't make every project's hooks check again.
const listeners = new Map<string, Set<() => void>>();

/** Cloud isn't open yet: the sidebar stays on this computer whatever was saved, and Cloud's switch is disabled. */
const CLOUD_COMING_SOON = true;

const keyOf = (projectId: string) => `rokura.machineSide.${projectId}`;
const emit = (projectId: string) => listeners.get(projectId)?.forEach(l => l());

const subscribers = new Map<string, (l: () => void) => () => void>();

/** A stable subscribe function per project, as useSyncExternalStore resubscribes when it changes. */
function subscribeTo(projectId: string) {
  let subscribe = subscribers.get(projectId);

  if (!subscribe) {
    subscribe = (l: () => void) => {
      let set = listeners.get(projectId);
      if (!set) listeners.set(projectId, (set = new Set()));
      set.add(l);

      return () => {
        set.delete(l);
      };
    };

    subscribers.set(projectId, subscribe);
  }

  return subscribe;
}

function getSide(projectId: string): Placement {
  if (CLOUD_COMING_SOON) return 'local';

  let side = sides.get(projectId);

  if (!side) {
    try {
      side =
        localStorage.getItem(keyOf(projectId)) === 'cloud' ? 'cloud' : 'local';
    } catch {
      side = 'local';
    }

    sides.set(projectId, side);
  }

  return side;
}

function setSide(projectId: string, side: Placement) {
  if (CLOUD_COMING_SOON && side === 'cloud') return;
  if (getSide(projectId) === side) return;
  sides.set(projectId, side);

  try {
    localStorage.setItem(keyOf(projectId), side);
  } catch {
    // Only costs remembering the choice.
  }

  emit(projectId);
}

/** Called by the project's places once they know whether it has a Cloud (it needs a git repository). */
export function setSwitchable(projectId: string, value: boolean): void {
  if ((switchable.get(projectId) ?? false) === value) return;
  switchable.set(projectId, value);
  emit(projectId);
}

export function useMachineSide(
  projectId: string,
): readonly [Placement, (side: Placement) => void] {
  const side = useSyncExternalStore(subscribeTo(projectId), () =>
    getSide(projectId),
  );

  const set = useCallback(
    (next: Placement) => setSide(projectId, next),
    [projectId],
  );

  return [side, set] as const;
}

/**
 * Places folded to their header row, per project: a place's key is `local`/`cloud` for a main checkout or the
 * worktree's id. The places on show register their keys, so the project's menu can fold or unfold them all.
 */
const folded = new Map<string, ReadonlySet<string>>();
const shownPlaces = new Map<string, readonly string[]>();
const foldKey = (projectId: string) => `rokura.foldedPlaces.${projectId}`;
const EMPTY: ReadonlySet<string> = new Set();

function getFolded(projectId: string): ReadonlySet<string> {
  let set = folded.get(projectId);

  if (!set) {
    try {
      const saved = JSON.parse(
        localStorage.getItem(foldKey(projectId)) ?? '[]',
      );

      set = Array.isArray(saved) ? new Set(saved.map(String)) : EMPTY;
    } catch {
      set = EMPTY;
    }

    folded.set(projectId, set);
  }

  return set;
}

function setFolded(projectId: string, next: ReadonlySet<string>) {
  folded.set(projectId, next);

  try {
    localStorage.setItem(foldKey(projectId), JSON.stringify([...next]));
  } catch {
    // Only costs remembering the choice.
  }

  emit(projectId);
}

export function toggleFolded(projectId: string, place: string): void {
  const next = new Set(getFolded(projectId));
  if (!next.delete(place)) next.add(place);
  setFolded(projectId, next);
}

/** Folds every place on show, or unfolds them all when they already are. */
export function toggleFoldAll(projectId: string): void {
  const places = shownPlaces.get(projectId) ?? [];
  const current = getFolded(projectId);
  const all = places.length > 0 && places.every(p => current.has(p));
  const next = new Set(current);
  places.forEach(p => (all ? next.delete(p) : next.add(p)));
  setFolded(projectId, next);
}

export function setShownPlaces(
  projectId: string,
  places: readonly string[],
): void {
  const prev = shownPlaces.get(projectId);
  if (prev && prev.join('\0') === places.join('\0')) return;
  shownPlaces.set(projectId, places);
  emit(projectId);
}

export function useFolded(projectId: string): ReadonlySet<string> {
  return useSyncExternalStore(subscribeTo(projectId), () =>
    getFolded(projectId),
  );
}

/** Whether every place on show is folded, or null when the project shows no places. */
export function useAllFolded(projectId: string): boolean | null {
  return useSyncExternalStore(subscribeTo(projectId), () => {
    const places = shownPlaces.get(projectId) ?? [];
    if (!places.length) return null;
    const set = getFolded(projectId);

    return places.every(p => set.has(p));
  });
}

export function useSwitchable(projectId: string): boolean {
  return useSyncExternalStore(
    subscribeTo(projectId),
    () => switchable.get(projectId) ?? false,
  );
}
