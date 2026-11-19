import type {FileDiff} from '@n8n-loop/protocol/host-api/types';
import {useEffect, useRef, useState} from 'react';

import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

import type {FileChange} from './file-changes';

export type LoadedDiff = FileDiff | {error: string};
export type FileStatus = 'new' | 'deleted' | 'modified';

export function fileStatus(
  diff: LoadedDiff | undefined,
): FileStatus | undefined {
  if (!diff || 'error' in diff) return undefined;
  if (diff.original === '' && diff.modified !== '') return 'new';
  if (diff.modified === '' && diff.original !== '') return 'deleted';

  return 'modified';
}

/** Each thread's last loaded diffs, so switching back shows them at once instead of the previous thread's. */
const diffCache = new Map<string, Map<string, LoadedDiff>>();

/** How long edits must pause before diffs reload, so a run of edits loads once instead of once per edit. */
const RELOAD_DELAY_MS = 400;

/** Each changed file's before and after text, loaded once for the review page and the sidebar's tree. */
export function useFileDiffs(
  threadId: string | null,
  changes: FileChange[],
  /** Changes when HEAD moves, e.g. after a commit, so the diffs load again. */
  version = 0,
): Map<string, LoadedDiff> {
  const [entry, setEntry] = useState<{
    threadId: string | null;
    diffs: Map<string, LoadedDiff>;
  }>(() => ({
    threadId,
    diffs: (threadId && diffCache.get(threadId)) || new Map(),
  }));

  // Another thread's diffs may hold the same paths with different text, so they're never shown here.
  const diffs =
    entry.threadId === threadId
      ? entry.diffs
      : (threadId && diffCache.get(threadId)) || new Map();

  // Each file's edit count: another edit to a listed file changes its hunks, not its path, and should load it again.
  // A file the thread didn't edit has no hunks; git's line counts for it change instead.
  const signature = changes
    .map(c => `${c.hunks.length}:${c.additions}:${c.deletions}\t${c.path}`)
    .join('\n');

  /** What the last load covered, so the next one fetches only the files edited since. */
  const loaded = useRef<{
    threadId: string | null;
    version: number;
    edits: Map<string, string>;
  }>({threadId: null, version, edits: new Map()});

  useEffect(() => {
    if (!threadId || !signature) {
      loaded.current = {threadId, version, edits: new Map()};

      return setEntry({threadId, diffs: new Map()});
    }

    const current = new Map(
      signature.split('\n').map(line => {
        const tab = line.indexOf('\t');

        return [line.slice(tab + 1), line.slice(0, tab)] as const;
      }),
    );

    const prev = loaded.current;
    const fresh = prev.threadId !== threadId || prev.version !== version;
    const stale = [...current].flatMap(([path, edits]) =>
      fresh || prev.edits.get(path) !== edits ? [path] : [],
    );

    if (stale.length === 0) return;
    let live = true;

    // A thread opened fresh loads at once; edits arriving during a turn wait for a pause.
    const timer = setTimeout(
      () => {
        host
          .getFileDiffs(threadId, stale)
          .then(
            (ds): LoadedDiff[] => ds,
            (err): LoadedDiff[] =>
              stale.map(() => ({error: ipcErrorMessage(err)})),
          )
          .then(ds => {
            if (!live) return;
            const next = new Map(diffCache.get(threadId) ?? []);
            stale.forEach((path, i) => next.set(path, ds[i]!));
            // Files the thread no longer lists drop out.
            for (const path of next.keys())
              if (!current.has(path)) next.delete(path);
            diffCache.set(threadId, next);
            loaded.current = {threadId, version, edits: current};
            setEntry({threadId, diffs: next});
          });
      },
      fresh && prev.threadId !== threadId ? 0 : RELOAD_DELAY_MS,
    );

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [threadId, signature, version]);

  return diffs;
}

/** Lines added and removed in a file: git's count once its diff has loaded, the agent's edits until then. */
export function lineStats(
  change: FileChange,
  diff: LoadedDiff | undefined,
): {additions: number; deletions: number} {
  return diff && !('error' in diff) ? diff : change;
}

export function totalStats(
  changes: FileChange[],
  diffs: Map<string, LoadedDiff>,
) {
  let additions = 0;
  let deletions = 0;

  for (const c of changes) {
    const s = lineStats(c, diffs.get(c.path));
    additions += s.additions;
    deletions += s.deletions;
  }

  return {additions, deletions};
}
