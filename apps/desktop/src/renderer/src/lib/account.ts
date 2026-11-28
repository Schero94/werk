import type {AccountStatus} from '@n8n-loop/protocol/host-api/types';
import {useSyncExternalStore} from 'react';

import {local} from '@/lib/host';

/**
 * Shared desktop cloud account status across the window (the rail popover, Settings → Account & Cloud, and the
 * settings tab list). Returns `null` on web (where `local()` is absent) and before the first IPC read resolves.
 */
let status: AccountStatus | null = null;
const listeners = new Set<() => void>();
let stop: (() => void) | undefined;

function apply(next: AccountStatus) {
  status = next;
  listeners.forEach(l => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);

  if (!stop) {
    const api = local();

    if (api) {
      stop = api.onAccountChanged(apply);
      void api
        .accountStatus()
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

const snapshot = () => status;

/** Current desktop account status, kept live via `accountChanged`. Null on web or before initial load. */
export function useAccountStatus(): AccountStatus | null {
  return useSyncExternalStore(subscribe, snapshot);
}

/** Update the cached status after a direct IPC call (signIn, signOut, setServerUrl). */
export function setAccountStatus(next: AccountStatus): void {
  apply(next);
}

/** Single-letter initial for the avatar chip when signed in. */
export function accountInitial(
  account: AccountStatus['account'] | undefined,
): string {
  const source = (account?.name || account?.email || '').trim();

  return source ? source.charAt(0).toUpperCase() : '?';
}
