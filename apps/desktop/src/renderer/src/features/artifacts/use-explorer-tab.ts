import {useCallback, useState} from 'react';

/** The file explorer's tab: one per thread, since it shows the whole project. */
export const EXPLORER_TAB_ID = 'explorer:';
export const isExplorerTabId = (id: string): boolean => id === EXPLORER_TAB_ID;

/** A file to show in the explorer: picked and revealed in its tree. n changes on each request, so the same file can be revealed again. */
export interface ExplorerReveal {
  path: string;
  n: number;
}

/** Which threads have the explorer open, and the file each was last asked to show, kept while the app runs, like file tabs. */
export function useExplorerTab(threadId: string | null) {
  const [threads, setThreads] = useState<ReadonlySet<string>>(new Set());
  const [reveals, setReveals] = useState<ReadonlyMap<string, ExplorerReveal>>(
    new Map(),
  );

  /** Opens the explorer, showing the file at path ("folder-name/rest") when given; returns the tab's id. */
  const open = useCallback(
    (path?: string): string => {
      if (threadId) {
        setThreads(prev => new Set(prev).add(threadId));
        if (path)
          setReveals(prev =>
            new Map(prev).set(threadId, {
              path,
              n: (prev.get(threadId)?.n ?? 0) + 1,
            }),
          );
      }

      return EXPLORER_TAB_ID;
    },
    [threadId],
  );

  const close = useCallback(() => {
    if (!threadId) return;
    setThreads(prev => {
      const next = new Set(prev);
      next.delete(threadId);

      return next;
    });

    setReveals(prev => {
      const next = new Map(prev);
      next.delete(threadId);

      return next;
    });
  }, [threadId]);

  return {
    isOpen: threadId ? threads.has(threadId) : false,
    reveal: threadId ? (reveals.get(threadId) ?? null) : null,
    open,
    close,
  };
}
