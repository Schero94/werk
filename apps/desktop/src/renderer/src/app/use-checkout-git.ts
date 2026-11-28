import type {
  Placement,
  WorktreeStatus,
} from '@n8n-loop/protocol/host-api/types';
import {useEffect, useMemo, useState} from 'react';

import {cachedWorktreeStatus} from '@/features/sidebar';
import {host} from '@/lib/host';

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
  const start = useMemo(
    () => (projectId ? cachedWorktreeStatus(projectId, placement) : null),
    [projectId, placement],
  );

  const [read, setRead] = useState<{
    key: string;
    status: WorktreeStatus;
  } | null>(null);

  const key = `${placement}:${projectId}`;

  useEffect(() => {
    if (!projectId || !enabled) return;
    let live = true;

    const load = () =>
      void host
        .getWorktreeStatus(projectId, placement)
        .then(status => {
          if (live && status)
            setRead({key: `${placement}:${projectId}`, status});
        })
        .catch(() => undefined);

    // Turns end in bursts; one read covers a burst.
    const timer = setTimeout(load, 300);
    window.addEventListener('focus', load);

    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener('focus', load);
    };
  }, [projectId, placement, enabled, signature]);

  // Never another project's (or machine's) answer while this one's is on its way.
  const status = read?.key === key ? read.status : start;

  return status ? {git: status.git, branch: status.branch} : null;
}
