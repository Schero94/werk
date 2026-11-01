import {useCallback, useState} from 'react';

import {PROJECT_TABS, type ProjectTabId} from '@/features/projects';

const KEY = 'rokura.projectEditor';

/** Which project page is open. `projectId` is null while creating one. */
export interface ProjectEditor {
  projectId: string | null;
  tab: ProjectTabId;
}

function isTab(value: unknown): value is ProjectTabId {
  return PROJECT_TABS.some(tab => tab.id === value);
}

function readEditor(): ProjectEditor | undefined {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as {projectId?: unknown; tab?: unknown};
    if (!isTab(parsed.tab)) return undefined;

    if (parsed.projectId === null || typeof parsed.projectId === 'string') {
      return {projectId: parsed.projectId, tab: parsed.tab};
    }
  } catch {
    // A corrupt value just means the thread view.
  }

  return undefined;
}

function writeEditor(editor: ProjectEditor | undefined) {
  if (!editor) localStorage.removeItem(KEY);
  else localStorage.setItem(KEY, JSON.stringify(editor));
}

/** The open project page, remembered so a refresh stays there. */
export function useProjectEditor(): [
  ProjectEditor | undefined,
  (next: ProjectEditor | undefined) => void,
] {
  const [editor, setEditor] = useState(readEditor);
  const update = useCallback((next: ProjectEditor | undefined) => {
    writeEditor(next);
    setEditor(next);
  }, []);

  return [editor, update];
}
