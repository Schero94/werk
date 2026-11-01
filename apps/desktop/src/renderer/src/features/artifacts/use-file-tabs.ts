import {useCallback, useMemo, useState} from 'react';

/**
 * A project file the user opened from the transcript as an artifact, in its own tab. Unlike the agent's artifacts it
 * isn't part of the transcript: the tab just names the file, which is read again each time the tab opens.
 */
export interface FileTab {
  kind: 'file';
  id: string;
  /** The file's path in the project, as findFile gave it. */
  path: string;
  title: string;
}

const PREFIX = 'file:';
export const fileTabId = (path: string): string => PREFIX + path;
export const isFileTabId = (id: string): boolean => id.startsWith(PREFIX);

/** The file tabs open in each thread, kept while the app runs, like artifact tabs. */
export function useFileTabs(threadId: string | null) {
  const [byThread, setByThread] = useState<ReadonlyMap<string, FileTab[]>>(
    new Map(),
  );

  const update = useCallback(
    (fn: (tabs: FileTab[]) => FileTab[]) => {
      if (!threadId) return;
      setByThread(prev =>
        new Map(prev).set(threadId, fn(prev.get(threadId) ?? [])),
      );
    },
    [threadId],
  );

  const tabs = useMemo(
    () => (threadId ? (byThread.get(threadId) ?? []) : []),
    [byThread, threadId],
  );

  /** Opens a file's tab, or finds its open one; returns the tab's id. */
  const open = useCallback(
    (path: string): string => {
      const id = fileTabId(path);
      const title = path.split('/').filter(Boolean).at(-1) ?? path;
      update(list =>
        list.some(t => t.id === id)
          ? list
          : [...list, {kind: 'file', id, path, title}],
      );

      return id;
    },
    [update],
  );

  const close = useCallback(
    (id: string) => update(list => list.filter(t => t.id !== id)),
    [update],
  );

  return {tabs, open, close};
}
