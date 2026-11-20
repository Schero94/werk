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

export function useSwitchable(projectId: string): boolean {
  return useSyncExternalStore(
    subscribeTo(projectId),
    () => switchable.get(projectId) ?? false,
  );
}
