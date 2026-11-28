import type {Placement, ToolTab} from '@n8n-loop/protocol/host-api/types';
import {useEffect, useState} from 'react';

import {terminals} from '@/lib/host';

/**
 * The tabs of a checkout, kept up to date as they open, close, rename or end anywhere in the app. A project's Local and
 * its cloud machine are separate checkouts with separate tabs, even with the same worktree id (null).
 */
export function usePlaceTabs(
  projectId: string | null,
  worktreeId: string | null,
  placement: Placement = 'local',
): ToolTab[] {
  const [tabs, setTabs] = useState<ToolTab[]>([]);

  useEffect(() => {
    setTabs([]);
    const api = terminals(placement);
    // Where no terminal can open (this computer, from the web app) there are no tabs.
    if (!projectId || !api) return;
    let live = true;
    // A push is newer than whatever the first fetch returns, so once one arrives the fetch is ignored.
    let pushed = false;
    const off = api.onTabsChanged(p => {
      if (p.projectId !== projectId || p.worktreeId !== worktreeId) return;
      if ((p.placement ?? 'local') !== placement) return;
      pushed = true;
      setTabs(p.tabs);
    });

    api
      .getTabs({projectId, worktreeId, placement})
      .then(list => live && !pushed && setTabs(list))
      .catch(() => undefined);

    return () => {
      live = false;
      off();
    };
  }, [projectId, worktreeId, placement]);

  return tabs;
}
