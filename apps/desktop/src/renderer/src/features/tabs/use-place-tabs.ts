import type { ToolTab } from "@shared/types";
import { useEffect, useState } from "react";

/** A checkout of a project: its main one with a null `worktreeId`, or one of its worktrees. */
export interface Place {
  projectId: string;
  worktreeId: string | null;
}

/** The tabs of a checkout, kept up to date as they open, close, rename or end anywhere in the app. */
export function usePlaceTabs(projectId: string | null, worktreeId: string | null): ToolTab[] {
  const [tabs, setTabs] = useState<ToolTab[]>([]);

  useEffect(() => {
    setTabs([]);
    if (!projectId) return;
    let live = true;
    // A push is newer than whatever the first fetch returns, so once one arrives the fetch is ignored.
    let pushed = false;
    const off = window.rokura.onTabsChanged((p) => {
      if (p.projectId !== projectId || p.worktreeId !== worktreeId) return;
      pushed = true;
      setTabs(p.tabs);
    });
    window.rokura
      .getTabs({ projectId, worktreeId })
      .then((list) => live && !pushed && setTabs(list))
      .catch(() => undefined);
    return () => {
      live = false;
      off();
    };
  }, [projectId, worktreeId]);

  return tabs;
}
