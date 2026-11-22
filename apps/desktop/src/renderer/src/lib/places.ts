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

/** A new thread's page in a place: its unsent text, files and tabs belong to that place alone. */
export const newThreadKey = (
  projectId: string,
  worktreeId: string | null,
  placement: Placement,
): string => `new:${projectId}:${worktreeId ?? placement}`;

/** Whether two places are the same checkout. */
export const samePlace = (a: Place, b: Place) =>
  a.projectId === b.projectId &&
  a.worktreeId === b.worktreeId &&
  (a.worktreeId !== null ||
    (a.placement ?? 'local') === (b.placement ?? 'local'));

/**
 * The place's latest thread among those the sidebar lists there: archived threads and runs of the old automations
 * (listed with the bot that took each over) are left out.
 */
export function latestThreadIn(
  threads: readonly ThreadSummary[],
  place: Place,
): ThreadSummary | null {
  let latest: ThreadSummary | null = null;

  for (const t of threads) {
    if (t.archivedAt || t.automationId || t.reviewOf || t.privateTo) continue;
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

/** A place's key for what it last showed: Local and Cloud's main checkouts are two places. */
const viewKey = (place: Place) =>
  `${place.projectId}:${place.worktreeId ?? place.placement ?? 'local'}`;

const VIEWS_KEY = 'rokura.placeViews';

/** What each place last showed: a thread's id, or null for its new thread view. Kept across restarts. */
const lastViews: Record<string, string | null> = (() => {
  try {
    const saved = localStorage.getItem(VIEWS_KEY);

    return saved ? (JSON.parse(saved) as Record<string, string | null>) : {};
  } catch {
    return {};
  }
})();

const PROJECT_PLACES_KEY = 'rokura.projectPlaces';

/** The place each project was last in, so going back to a project lands in its checkout as it was left. */
const lastPlaces: Record<string, Place> = (() => {
  try {
    const saved = localStorage.getItem(PROJECT_PLACES_KEY);

    return saved ? (JSON.parse(saved) as Record<string, Place>) : {};
  } catch {
    return {};
  }
})();

/** Notes what a place shows now (a thread, or null for its new thread view), so going back to it returns there. */
export function rememberPlaceView(place: Place, threadId: string | null): void {
  const key = viewKey(place);
  const prev = lastPlaces[place.projectId];
  const samePlaceAsBefore = prev !== undefined && samePlace(prev, place);
  if (key in lastViews && lastViews[key] === threadId && samePlaceAsBefore)
    return;
  lastViews[key] = threadId;
  lastPlaces[place.projectId] = place;

  try {
    localStorage.setItem(VIEWS_KEY, JSON.stringify(lastViews));
    localStorage.setItem(PROJECT_PLACES_KEY, JSON.stringify(lastPlaces));
  } catch {
    // Remembering is a convenience; without storage the place opens its latest thread instead.
  }
}

/**
 * Goes back to a project as it was left: the place it was last in, as that place was left. A project never visited
 * opens its latest thread anywhere, or a new thread on Local when it has none.
 */
export async function returnToProject(
  threads: readonly ThreadSummary[],
  projectId: string,
): Promise<void> {
  const last = lastPlaces[projectId];
  if (last) return returnToPlace(threads, last);

  let latest: ThreadSummary | null = null;

  for (const t of threads) {
    if (t.projectId !== projectId) continue;
    if (t.archivedAt || t.automationId || t.reviewOf || t.privateTo) continue;
    if (!latest || t.updatedAt > latest.updatedAt) latest = t;
  }

  if (latest) await host.openThread(latest.id);
  else await host.newThread(projectId);
}

/**
 * Goes back to a place as it was left: the thread last open there, or its new thread view. A place never visited, or
 * whose thread is gone (archived, deleted, moved elsewhere), opens like `openPlace`.
 */
export async function returnToPlace(
  threads: readonly ThreadSummary[],
  place: Place,
): Promise<void> {
  const key = viewKey(place);
  const last = lastViews[key];

  if (key in lastViews && last === null) {
    await host.newThread(
      place.projectId,
      place.worktreeId ?? undefined,
      place.placement,
    );

    return;
  }

  const thread = last ? threads.find(t => t.id === last) : undefined;

  if (
    thread &&
    !thread.archivedAt &&
    samePlace(
      {
        projectId: thread.projectId,
        worktreeId: thread.worktreeId ?? null,
        placement: thread.placement,
      },
      place,
    )
  )
    await host.openThread(thread.id);
  else await openPlace(threads, place);
}

/** What the agent is asked when a merge or rebase hit conflicts, from the sidebar's notice or the conflicts page. */
export const RESOLVE_CONFLICTS_PROMPT =
  "A merge or rebase here hit conflicts. Resolve them: look at `git status`, fix each conflicted file, stage them and finish the merge or rebase. Don't discard either side's changes without saying so.";
