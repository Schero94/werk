import type {
  KeepAwakeMode,
  KeepAwakeState,
} from '@n8n-loop/protocol/host-api/ipc';
import {useSyncExternalStore} from 'react';

import {local} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';
import {notify} from '@/lib/notify';

/**
 * When this computer is kept from sleeping, shared by the rail's coffee button and Settings → Agent. Null on web
 * (where `local()` is absent) and before the first read.
 */
let state: KeepAwakeState | null = null;
const listeners = new Set<() => void>();
let stop: (() => void) | undefined;

function apply(next: KeepAwakeState) {
  state = next;
  listeners.forEach(l => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);

  if (!stop) {
    const api = local();

    if (api) {
      stop = api.onKeepAwakeChanged(apply);
      void api
        .keepAwake()
        .then(apply)
        .catch(() => {});
    }
  }

  return () => {
    listeners.delete(listener);

    if (!listeners.size) {
      stop?.();
      stop = undefined;
    }
  };
}

const snapshot = () => state;

/** The keep-awake choice and whether it's keeping the computer awake now, kept live via `keepAwakeChanged`. */
export function useKeepAwake(): KeepAwakeState | null {
  return useSyncExternalStore(subscribe, snapshot);
}

export function setKeepAwake(mode: KeepAwakeMode): void {
  void local()
    ?.setKeepAwake(mode)
    .then(apply)
    .catch(err => notify(ipcErrorMessage(err), 'error'));
}
