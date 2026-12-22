import {useSyncExternalStore} from 'react';

import {viewState} from '@/lib/view-state';

import {type Folders, readFolders, withFolder} from './folder-model';

/**
 * The user's folders, in the host's view state, so every window and device shows the same tree.
 * ponytail: only the app reads them; move them to a workspace collection on the host when agents need to file threads.
 */
const KEY = 'threadFolders';

const listeners = new Set<() => void>();
const emit = () => listeners.forEach(l => l());
let cache: Folders | null = null;

export const current = (): Folders =>
  (cache ??= readFolders(viewState.get(KEY)));

export function save(next: Folders): void {
  if (next === current()) return;
  cache = next;
  viewState.set(KEY, next);
  emit();
}

// Another window or device changed them: read them again.
viewState.subscribe(KEY, () => {
  cache = null;
  emit();
});

const subscribe = (l: () => void) => {
  listeners.add(l);

  return () => {
    listeners.delete(l);
  };
};

/** The user's folders, kept up to date. */
export const useFolders = (): Folders =>
  useSyncExternalStore(subscribe, current);

/** Makes a folder and returns its id, so the caller can start renaming it. */
export function createFolder(parentId: string | null): string {
  const id = crypto.randomUUID();
  save(withFolder(current(), {id, name: 'New folder', parentId}));

  return id;
}
