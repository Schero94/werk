import type {ThreadSummary, Workspace} from '@n8n-loop/protocol/host-api/types';
import {useEffect} from 'react';

import {host} from '@/lib/host';
import {dismissNotice, showNotice} from '@/lib/notify';
import {remeasureGlide} from '@/lib/use-glide';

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
 * The thread that opens when a new thread's page, listed above the sidebar's threads, is archived while open: the
 * first listed thread `near` picks (its own place's, in a project's column), else the list's first. Undefined when
 * the list is empty.
 */
export function listedBelowDraft(
  near?: (thread: ThreadSummary) => boolean,
): string | undefined {
  const threads = shown?.threads ?? [];
  const own =
    near &&
    listed.find(id => {
      const t = threads.find(x => x.id === id);

      return t ? near(t) : false;
    });

  return own || listed[0];
}

/** How long an archived row takes to fold away. */
const CLOSE_DURATION = 90;

/**
 * Folds the sidebar's rows for `ids` (threads' ids, or new threads' page keys, marked `data-archive-row`) shut, so an
 * archived row closes rather than vanishing; resolves once they're shut. Rows not shown, or reduced motion on, resolve
 * at once. They stay shut until the list drops them.
 */
export async function closeRows(ids: readonly string[]): Promise<void> {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const rows = ids.flatMap(id => [
    ...document.querySelectorAll<HTMLElement>(
      `[data-archive-row="${CSS.escape(id)}"]`,
    ),
  ]);

  await Promise.all(
    rows.map(row => {
      row.style.overflow = 'hidden';
      // The list's gap next to the row closes too, or the rows below jump by it when the row goes.
      const gap = row.parentElement
        ? parseFloat(getComputedStyle(row.parentElement).rowGap) || 0
        : 0;

      const side = row.nextElementSibling ? 'marginBottom' : 'marginTop';
      const shut =
        row.nextElementSibling || row.previousElementSibling ? gap : 0;

      return row
        .animate(
          [
            {height: `${row.offsetHeight}px`, opacity: 1, [side]: '0px'},
            {height: '0px', opacity: 0, [side]: `${-shut}px`},
          ],
          {
            duration: CLOSE_DURATION,
            easing: 'cubic-bezier(0.4, 0, 1, 1)',
            fill: 'forwards',
          },
        )
        .finished.catch(() => undefined);
    }),
  );

  // The rows below have already closed the gap; their lists mustn't slide them up again when the row goes.
  for (const row of rows) remeasureGlide(row);

  // A row the list kept after all (the archive failed) opens back up.
  setTimeout(() => {
    for (const row of rows) {
      if (!row.isConnected) continue;
      row.style.overflow = '';
      row.getAnimations().forEach(a => a.cancel());
    }
  }, 3000);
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
  if (archived) await closeRows(ids);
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
