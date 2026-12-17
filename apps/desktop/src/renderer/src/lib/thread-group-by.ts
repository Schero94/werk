import {useSyncExternalStore} from 'react';

/** How a project's Threads list is grouped: by place (Local and its worktrees), or by Linear issue status. */
export type ThreadGroupBy = 'place' | 'status';

const STORAGE_KEY = 'rokura:thread-group-by';
const listeners = new Set<() => void>();
let fallback: ThreadGroupBy = 'place';

function read(): ThreadGroupBy {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'status' ? 'status' : 'place';
  } catch {
    return fallback;
  }
}

export function setThreadGroupBy(value: ThreadGroupBy): void {
  fallback = value;

  try {
    localStorage.setItem(STORAGE_KEY, value);
  } catch {
    // Keep the choice for this session when storage is unavailable.
  }

  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  // Another window changing it.
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || !event.key) listener();
  };

  window.addEventListener('storage', onStorage);

  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

/** The user's choice, the same in every project and window. */
export function useThreadGroupBy(): ThreadGroupBy {
  return useSyncExternalStore(subscribe, read);
}
