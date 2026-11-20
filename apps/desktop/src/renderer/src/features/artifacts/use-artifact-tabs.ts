import {useCallback, useMemo} from 'react';

import {isTabOf, useKeptByKey} from '@/lib/kept-tabs';

import {
  type ArtifactAt,
  type Artifacts,
  type ArtifactTab,
  artifactTabId,
} from './model';

const isArtifactTab = (v: unknown): v is ArtifactTab =>
  isTabOf('artifact')(v) && typeof (v as ArtifactTab).group === 'string';

/**
 * The artifact tabs open in each thread, kept across restarts so going to another thread and back finds them as
 * they were. Tabs whose artifact the transcript no longer has (e.g. not loaded yet) are left out.
 */
export function useArtifactTabs(threadId: string | null, artifacts: Artifacts) {
  const [byThread, setByThread] = useKeptByKey(
    'rokura.artifactTabs',
    isArtifactTab,
  );

  const update = useCallback(
    (fn: (tabs: ArtifactTab[]) => ArtifactTab[]) => {
      if (!threadId) return;
      setByThread(prev =>
        new Map(prev).set(threadId, fn(prev.get(threadId) ?? [])),
      );
    },
    [threadId],
  );

  const tabs = useMemo(
    () =>
      (threadId ? (byThread.get(threadId) ?? []) : []).filter(t =>
        artifacts.byGroup.has(t.group),
      ),
    [byThread, threadId, artifacts],
  );

  /** Opens an artifact's tab at `at`, or moves its open tab there; returns the tab's id. */
  const open = useCallback(
    (at: ArtifactAt): string => {
      const id = artifactTabId(at.group);
      const tab: ArtifactTab = {kind: 'artifact', id, ...at};
      update(list =>
        list.some(t => t.id === id)
          ? list.map(t => (t.id === id ? tab : t))
          : [...list, tab],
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
