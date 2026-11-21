import type {ThreadSummary, Workspace} from '@n8n-loop/protocol/host-api/types';
import {useEffect} from 'react';

import {host} from '@/lib/host';
import {dismissNotice, showNotice} from '@/lib/notify';

/** The workspace as the app last showed it: the archived threads' titles, and which one was open. */
let shown: Workspace | null = null;

/** Keeps the workspace the app shows, so an archive's notice can name the threads and undo can reopen the open one. */
export function useArchiveWorkspace(workspace: Workspace | null): void {
  useEffect(() => {
    shown = workspace;
  }, [workspace]);
}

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

/**
 * Archives the threads (or brings them back with `false`); every archive action goes through here. Archiving shows a
 * notice with Undo, which brings them back and reopens the one that was open.
 */
export async function archiveThreads(
  ids: readonly string[],
  archived = true,
): Promise<void> {
  const before = shown;
  await host.archiveThreads(
    [...ids],
    archived,
    archived ? nextAfter(ids) : undefined,
  );

  if (archived && ids.length > 0) showUndo(ids, before);
}

const UNDO_DURATION = 6000;

function showUndo(ids: readonly string[], before: Workspace | null): void {
  const open = before?.activeThreadId;
  const reopen = open && ids.includes(open) ? open : null;
  const title =
    ids.length === 1
      ? before?.threads.find(t => t.id === ids[0])?.title
      : undefined;

  const id = showNotice({
    tone: 'done',
    title:
      ids.length === 1 ? 'Thread archived' : `${ids.length} threads archived`,
    lines: title ? [title] : undefined,
    duration: UNDO_DURATION,
    actions: [
      {
        label: 'Undo',
        onClick: () => {
          dismissNotice(id);
          void host
            .archiveThreads([...ids], false)
            .then(() => (reopen ? host.openThread(reopen) : undefined));
        },
      },
    ],
  });
}
