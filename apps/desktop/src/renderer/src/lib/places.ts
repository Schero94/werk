import type {Placement, ThreadSummary} from '@n8n-loop/protocol/host-api/types';

import {host} from './host';

/**
 * One checkout of a project: a worktree, or the main checkout (null). The main checkout is one per placement, so its
 * `placement` says which (Local when left out); a worktree is on one machine already.
 */
export interface Place {
  projectId: string;
  worktreeId: string | null;
  placement?: Placement;
}

/** A checkout's key, e.g. for the conflicts page: its worktree, or the main checkout. */
export const placeKey = (projectId: string, worktreeId: string | null) =>
  `${projectId}:${worktreeId ?? ''}`;

/** Whether two places are the same checkout. */
export const samePlace = (a: Place, b: Place) =>
  a.projectId === b.projectId &&
  a.worktreeId === b.worktreeId &&
  (a.worktreeId !== null ||
    (a.placement ?? 'local') === (b.placement ?? 'local'));

/**
 * The place's latest thread among those the sidebar lists there: archived threads and automation runs (which live in
 * the Inbox) are left out.
 */
export function latestThreadIn(
  threads: readonly ThreadSummary[],
  place: Place,
): ThreadSummary | null {
  let latest: ThreadSummary | null = null;

  for (const t of threads) {
    if (t.archivedAt || t.automationId) continue;
    if (
      !samePlace(
        {
          projectId: t.projectId,
          worktreeId: t.worktreeId ?? null,
          placement: t.placement,
        },
        place,
      )
    )
      continue;
    if (!latest || t.updatedAt > latest.updatedAt) latest = t;
  }

  return latest;
}

/** Goes to a place: its latest thread, or a new one there when it has none. */
export async function openPlace(
  threads: readonly ThreadSummary[],
  place: Place,
): Promise<void> {
  const latest = latestThreadIn(threads, place);

  if (latest) await host.openThread(latest.id);
  else
    await host.newThread(
      place.projectId,
      place.worktreeId ?? undefined,
      place.placement,
    );
}

/** What the agent is asked when a merge or rebase hit conflicts, from the sidebar's notice or the conflicts page. */
export const RESOLVE_CONFLICTS_PROMPT =
  "A merge or rebase here hit conflicts. Resolve them: look at `git status`, fix each conflicted file, stage them and finish the merge or rebase. Don't discard either side's changes without saying so.";
