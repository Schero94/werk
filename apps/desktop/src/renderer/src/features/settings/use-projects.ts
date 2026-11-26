import type {Project} from '@n8n-loop/protocol/host-api/types';
import {useEffect, useState} from 'react';

import {host} from '@/lib/host';

/** The workspace's projects, kept current. */
export function useProjects(): Project[] {
  const [projects, setProjects] = useState<Project[]>([]);

  useEffect(() => {
    void host.getWorkspace().then(w => setProjects(w.projects));

    return host.onWorkspaceChanged(w => setProjects(w.projects));
  }, []);

  return projects;
}
