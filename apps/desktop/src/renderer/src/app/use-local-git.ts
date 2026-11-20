import type {WorktreeStatus} from '@n8n-loop/protocol/host-api/types';
import {useEffect, useMemo, useState} from 'react';

import {host} from '@/lib/host';

/** The sidebar keeps the last status it read per project here; the title bar starts from it. */
const cacheKeyOf = (projectId: string) => `rokura.worktreeStatus.${projectId}`;

function cached(projectId: string): WorktreeStatus | null {
  try {
    const saved = localStorage.getItem(cacheKeyOf(projectId));

    return saved ? (JSON.parse(saved) as WorktreeStatus) : null;
  } catch {
    return null;
  }
}

/**
 * Whether a project's own checkout on this computer is a git repository, and the branch it's on, for the title bar.
 * Starts from what the sidebar last saw, then asks git again when `signature` changes and when the window regains
 * focus. Null while unknown, and for no project.
 */
export function useLocalGit(
  projectId: string | null,
  enabled: boolean,
  signature: string,
): Pick<WorktreeStatus, 'git' | 'branch'> | null {
  const start = useMemo(
    () => (projectId ? cached(projectId) : null),
    [projectId],
  );

  const [read, setRead] = useState<{
    projectId: string;
    status: WorktreeStatus;
  } | null>(null);

  useEffect(() => {
    if (!projectId || !enabled) return;
    let live = true;

    const load = () =>
      void host
        .getWorktreeStatus(projectId, 'local')
        .then(status => {
          if (live && status) setRead({projectId, status});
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
  }, [projectId, enabled, signature]);

  // Never another project's answer while this one's is on its way.
  const status = read?.projectId === projectId ? read.status : start;

  return status ? {git: status.git, branch: status.branch} : null;
}
