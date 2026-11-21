import {createContext} from 'react';

import type {Grouped} from './group-items';

/**
 * What the user opened in a thread's transcript, kept outside the rows so it survives them remounting. When a turn
 * ends, its work moves into a new "Worked for…" block, which remounts every row inside; without this, everything the
 * user had open would close under them.
 *
 * Keys: `t:<call id>` for an open tool or subagent row, and `g:<item id>` for every item of an open activity group, so
 * the group still matches after the fold regroups it. A "Worked for…" block's own open or closed choice is kept by its
 * id and always wins.
 */
export interface Expanded {
  rows: Set<string>;
  worked: Map<string, boolean>;
}

export const newExpanded = (): Expanded => ({
  rows: new Set(),
  worked: new Map(),
});

/** How many threads keep what was open; the most recently viewed are kept. */
const KEPT = 16;
const byThread = new Map<string, Expanded>();

/** The thread's store, created on first use, and moved to the end of the recently viewed. */
export function expandedFor(threadId: string): Expanded {
  const found = byThread.get(threadId);
  if (found) byThread.delete(threadId);
  const store = found ?? newExpanded();

  byThread.set(threadId, store);

  for (const oldest of byThread.keys()) {
    if (byThread.size <= KEPT) break;
    byThread.delete(oldest);
  }

  return store;
}

/** The transcript's store. Rows write it when toggled and read it when they render; changing it re-renders nothing. */
export const ExpandedContext = createContext<Expanded>(newExpanded());

export const toolKey = (id: string): string => `t:${id}`;
export const groupKeys = (items: {id: string}[]): string[] =>
  items.map(i => `g:${i.id}`);

export const isOpen = (store: Expanded, keys: string[]): boolean =>
  keys.some(k => store.rows.has(k));

export function setOpen(store: Expanded, keys: string[], open: boolean): void {
  for (const k of keys) {
    if (open) store.rows.add(k);
    else store.rows.delete(k);
  }
}

/** Records that the user opened or closed a "Worked for…" block, which then mounts that way from now on. */
export function setWorked(store: Expanded, id: string, open: boolean): void {
  store.worked.set(id, open);
}

/** Every key a row inside `item` can be open under. */
function keysOf(item: Grouped): string[] {
  switch (item.kind) {
    case 'worked':
      return item.items.flatMap(keysOf);
    case 'activity':
      return [...groupKeys(item.items), ...item.items.map(i => toolKey(i.id))];
    case 'agents':
      return item.calls.map(c => toolKey(c.id));
    case 'proposal':
      return item.call ? [toolKey(item.call.id)] : [];
    case 'threads':
      return item.items.flatMap(i => (i.call ? [toolKey(i.call.id)] : []));
    default:
      return [];
  }
}

/** Whether a "Worked for…" block mounts open: the user's own choice for it, else whether anything inside is open. */
export function workedOpen(
  store: Expanded,
  item: Extract<Grouped, {kind: 'worked'}>,
): boolean {
  return store.worked.get(item.id) ?? isOpen(store, keysOf(item));
}
