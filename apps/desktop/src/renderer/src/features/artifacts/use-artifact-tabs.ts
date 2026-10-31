import { useCallback, useMemo, useState } from "react";
import { type ArtefactAt, type Artefacts, type ArtefactTab, artefactTabId } from "./model";

/**
 * The artefact tabs open in each thread, kept while the app runs so going to another thread and back finds them as
 * they were. Tabs whose artefact the transcript no longer has (e.g. not loaded yet) are left out.
 */
export function useArtefactTabs(threadId: string | null, artefacts: Artefacts) {
  const [byThread, setByThread] = useState<ReadonlyMap<string, ArtefactTab[]>>(new Map());

  const update = useCallback(
    (fn: (tabs: ArtefactTab[]) => ArtefactTab[]) => {
      if (!threadId) return;
      setByThread((prev) => new Map(prev).set(threadId, fn(prev.get(threadId) ?? [])));
    },
    [threadId],
  );

  const tabs = useMemo(
    () => (threadId ? (byThread.get(threadId) ?? []) : []).filter((t) => artefacts.byGroup.has(t.group)),
    [byThread, threadId, artefacts],
  );

  /** Opens an artefact's tab at `at`, or moves its open tab there; returns the tab's id. */
  const open = useCallback(
    (at: ArtefactAt): string => {
      const id = artefactTabId(at.group);
      const tab: ArtefactTab = { kind: "artefact", id, ...at };
      update((list) => (list.some((t) => t.id === id) ? list.map((t) => (t.id === id ? tab : t)) : [...list, tab]));
      return id;
    },
    [update],
  );

  const close = useCallback((id: string) => update((list) => list.filter((t) => t.id !== id)), [update]);

  return { tabs, open, close };
}
