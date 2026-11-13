import type {SkillsView} from '@n8n-loop/protocol';
import {useEffect, useState} from 'react';

import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

/** The skills for a project (or the global settings when null), read again whenever the window regains focus. */
export function useSkills(projectId: string | null) {
  const [view, setView] = useState<SkillsView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;

    const refresh = async () => {
      try {
        const next = await host.skills(projectId ? {projectId} : {});
        if (!live) return;
        setView(next);
        setError(null);
      } catch (err) {
        if (live) setError(ipcErrorMessage(err));
      }
    };

    void refresh();
    window.addEventListener('focus', refresh);

    return () => {
      live = false;
      window.removeEventListener('focus', refresh);
    };
  }, [projectId]);

  return {view, error};
}
