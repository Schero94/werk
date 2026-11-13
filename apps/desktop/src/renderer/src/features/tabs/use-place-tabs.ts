import type {ToolTab} from '@n8n-loop/protocol/host-api/types';
import {useEffect, useState} from 'react';

import {local as localApi} from '@/lib/host';

/** The tabs of a checkout, kept up to date as they open, close, rename or end anywhere in the app. */
export function usePlaceTabs(
  projectId: string | null,
  worktreeId: string | null,
): ToolTab[] {
  const [tabs, setTabs] = useState<ToolTab[]>([]);

  useEffect(() => {
    setTabs([]);
    const local = localApi();
    // Tabs (terminals) live on the host's machine, so a remote host has none.
    if (!projectId || !local) return;
    let live = true;
    // A push is newer than whatever the first fetch returns, so once one arrives the fetch is ignored.
    let pushed = false;
    const off = local.onTabsChanged(p => {
      if (p.projectId !== projectId || p.worktreeId !== worktreeId) return;
      pushed = true;
      setTabs(p.tabs);
    });

    local
      .getTabs({projectId, worktreeId})
      .then(list => live && !pushed && setTabs(list))
      .catch(() => undefined);

    return () => {
      live = false;
      off();
    };
  }, [projectId, worktreeId]);

  return tabs;
}
