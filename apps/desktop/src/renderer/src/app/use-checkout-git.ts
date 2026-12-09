import type {
  Placement,
  WorktreeStatus,
} from '@n8n-loop/protocol/host-api/types';
import {useEffect, useMemo, useRef, useState} from 'react';

import {cachedWorktreeStatus} from '@/features/sidebar';
import {host} from '@/lib/host';

/** Aligned with `useGitState` and `useWorktreeStatus` so turn-end bursts coalesce. */
const REFRESH_DELAY_MS = 400;

/** Last loaded status per checkout so switching projects never drops git tabs while waiting to re-fetch. */
const checkoutGitCache = new Map<string, WorktreeStatus>();

/**
 * Whether a project's main checkout on one machine (this computer's, or its cloud machine's) is a git repository, and
 * the branch it's on, for the title bar. Starts from what the sidebar last saw, then asks git again when `signature`
 * changes and when the window regains focus. Null while unknown, and for no project.
 */
export function useCheckoutGit(
  projectId: string | null,
  placement: Placement,
  enabled: boolean,
  signature: string,
): Pick<WorktreeStatus, 'git' | 'branch'> | null {
  const key = `${placement}:${projectId}`;

  const start = useMemo(
    () =>
      projectId
        ? (checkoutGitCache.get(key) ??
          cachedWorktreeStatus(projectId, placement))
        : null,
    [key, projectId, placement],
  );

  const [read, setRead] = useState<{
    key: string;
    status: WorktreeStatus;
  } | null>(null);

  const shownKey = useRef<string | null>(null);

  useEffect(() => {
    if (!projectId || !enabled) return;
    let live = true;

    const load = () =>
      void host
        .getWorktreeStatus(projectId, placement)
        .then(status => {
          if (!status) return;
          checkoutGitCache.set(key, status);
          if (live) setRead({key, status});
        })
        .catch(() => undefined);

    // Switching projects reads right away; turns end in bursts so signature updates wait.
    const switched = shownKey.current !== key;
    shownKey.current = key;
    const timer = setTimeout(load, switched ? 0 : REFRESH_DELAY_MS);
    window.addEventListener('focus', load);

    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener('focus', load);
    };
  }, [key, projectId, placement, enabled, signature]);

  // Never another project's (or machine's) answer while this one's is on its way.
  const status = read?.key === key ? read.status : start;
  const git = status?.git;
  const branch = status?.branch;

  return useMemo(
    () => (git !== undefined ? {git, branch: branch ?? null} : null),
    [git, branch],
  );
}
