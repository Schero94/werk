import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {useEffect} from 'react';

import {host} from '@/lib/host';

/** The threads the sidebar lists now, top to bottom: Home's Recent or the shown project's Threads. */
let listed: readonly string[] = [];

/**
 * Keeps the sidebar's list as the order archiving moves through. Home and a project's column each call it with what
 * they show, so archiving the open thread from anywhere (a row, the changes bar, the tab's menu) opens the row below
 * it there, the way the list the user sees reads.
 */
export function useArchiveOrder(threads: readonly ThreadSummary[]): void {
  useEffect(() => {
    const ids = threads.map(t => t.id);
    listed = ids;

    return () => {
      if (listed === ids) listed = [];
    };
  }, [threads]);
}

/**
 * The thread that opens when `ids` are archived while one of them is open: the first row below them in the sidebar's
 * list, the nearest above when they were last, null when nothing is left. Undefined when the list doesn't show them,
 * so the host picks from the thread's project.
 */
function nextAfter(ids: readonly string[]): string | null | undefined {
  const gone = new Set(ids);
  const first = listed.findIndex(id => gone.has(id));
  if (first === -1) return undefined;
  const last = listed.findLastIndex(id => gone.has(id));
  const below = listed.slice(last + 1).find(id => !gone.has(id));
  const above = listed.slice(0, first).findLast(id => !gone.has(id));

  return below ?? above ?? null;
}

/** Archives the threads (or brings them back with `false`); every archive action goes through here. */
export function archiveThreads(
  ids: readonly string[],
  archived = true,
): Promise<void> {
  return host.archiveThreads(
    [...ids],
    archived,
    archived ? nextAfter(ids) : undefined,
  );
}
