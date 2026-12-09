import type {
  BranchPr,
  Placement,
  WorktreeStatus,
} from '@n8n-loop/protocol/host-api/types';
import {useCallback, useEffect, useRef, useState} from 'react';

import {host} from '@/lib/host';

/** Aligned with `useGitState` and `useCheckoutGit` so turn-end bursts coalesce. */
const REFRESH_DELAY_MS = 400;

const cacheKeyOf = (projectId: string, placement: Placement) =>
  placement === 'cloud'
    ? `rokura.worktreeStatus.cloud.${projectId}`
    : `rokura.worktreeStatus.${projectId}`;

const prCacheKeyOf = (projectId: string, placement: Placement) =>
  placement === 'cloud'
    ? `rokura.worktreePrs.cloud.${projectId}`
    : `rokura.worktreePrs.${projectId}`;

export function cachedWorktreePrs(
  projectId: string,
  placement: Placement,
): Record<string, BranchPr | null> {
  try {
    const saved = localStorage.getItem(prCacheKeyOf(projectId, placement));

    return saved ? (JSON.parse(saved) as Record<string, BranchPr | null>) : {};
  } catch {
    return {};
  }
}

/**
 * Pull requests for a project's worktrees, by worktree id. Loaded beside `useWorktreeStatus` so `gh`'s network wait
 * never slows down local git state, and cached so the sidebar keeps its Finished grouping across reloads.
 */
export function useWorktreePrs(
  projectId: string,
  enabled: boolean,
  signature: string,
  placement: Placement,
): Record<string, BranchPr | null> {
  const cacheKey = prCacheKeyOf(projectId, placement);
  const [prs, setPrs] = useState<Record<string, BranchPr | null>>(() =>
    cachedWorktreePrs(projectId, placement),
  );

  const latest = useRef(0);
  const load = useCallback(async () => {
    const id = ++latest.current;
    const next = await host
      .getWorktreePrs(projectId, placement)
      .catch(() => undefined);

    if (next && id === latest.current) {
      setPrs(next);

      try {
        localStorage.setItem(cacheKey, JSON.stringify(next));
      } catch {
        // Ignore storage quota errors; next load will refresh.
      }
    }
  }, [projectId, cacheKey, placement]);

  const loadedOnce = useRef(false);
  useEffect(() => {
    if (!enabled) return;

    if (!loadedOnce.current) {
      loadedOnce.current = true;
      void load();

      return;
    }

    const timer = setTimeout(() => void load(), REFRESH_DELAY_MS);

    return () => clearTimeout(timer);
  }, [enabled, load, signature]);

  useEffect(() => {
    if (!enabled) return;
    const onFocus = () => void load();
    window.addEventListener('focus', onFocus);

    return () => window.removeEventListener('focus', onFocus);
  }, [enabled, load]);

  return prs;
}

/**
 * The git state last read for a project, without asking git again: what the sidebar showed, for places that name a
 * checkout the way the sidebar does (e.g. Local by its branch). Null when it was never read.
 */
export function cachedWorktreeStatus(
  projectId: string,
  placement: Placement,
): WorktreeStatus | null {
  try {
    const saved = localStorage.getItem(cacheKeyOf(projectId, placement));

    return saved ? (JSON.parse(saved) as WorktreeStatus) : null;
  } catch {
    return null;
  }
}

/**
 * A project's git state on one machine: its main checkout and worktrees. Read again when `signature` changes (after a
 * pause, as changes come in bursts) and when the window regains focus. `enabled` may depend on the state last read,
 * e.g. to keep reading a project that has no git yet.
 */
export function useWorktreeStatus(
  projectId: string,
  enabledWhen: boolean | ((status: WorktreeStatus | null) => boolean),
  signature: string,
  placement: Placement,
): readonly [WorktreeStatus | null, () => Promise<void>] {
  // Starts from the last status seen, so after a reload the project keeps its shape (Local, branch, badges) while
  // git is asked again, instead of showing a flat list that jumps once the answer lands.
  const cacheKey = cacheKeyOf(projectId, placement);

  const [status, setStatus] = useState<WorktreeStatus | null>(() =>
    cachedWorktreeStatus(projectId, placement),
  );

  const enabled =
    typeof enabledWhen === 'function' ? enabledWhen(status) : enabledWhen;

  const latest = useRef(0);
  const load = useCallback(async () => {
    // Several loads can be in flight at once; only the newest may land, or an old answer overwrites a new one.
    const id = ++latest.current;
    const next = await host
      .getWorktreeStatus(projectId, placement)
      .catch(() => undefined);

    if (next && id === latest.current) {
      setStatus(next);

      try {
        localStorage.setItem(cacheKey, JSON.stringify(next));
      } catch {
        // A full or unavailable storage only costs the head start on the next reload.
      }
    }
  }, [projectId, cacheKey, placement]);

  // `signature` is what says the places changed. The first load runs at once; later ones wait for the burst to
  // settle, since each one spawns git per worktree.
  const loadedOnce = useRef(false);
  useEffect(() => {
    if (!enabled) return;

    if (!loadedOnce.current) {
      loadedOnce.current = true;
      load();

      return;
    }

    const timer = setTimeout(load, REFRESH_DELAY_MS);

    return () => clearTimeout(timer);
  }, [enabled, load, signature]);

  useEffect(() => {
    if (!enabled) return;
    // Commits and edits made outside the app show up when the user comes back to it.
    window.addEventListener('focus', load);

    return () => window.removeEventListener('focus', load);
  }, [enabled, load]);

  return [status, load] as const;
}
