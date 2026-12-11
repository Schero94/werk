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

/**
 * Byte-budgeted LRU of each thread's last loaded diffs, so switching back shows them at once without retaining
 * gigabytes of before/after file text across long sessions.
 */
const MAX_DIFF_CACHE_THREADS = 8;
const MAX_DIFF_CACHE_BYTES = 25 * 1024 * 1024;
const diffCache = new Map<
  string,
  {diffs: Map<string, LoadedDiff>; bytes: number}
>();

let diffCacheBytes = 0;

function diffMapBytes(map: Map<string, LoadedDiff>): number {
  let total = 0;

  for (const d of map.values()) {
    total +=
      ('error' in d ? d.error.length : d.original.length + d.modified.length) *
      2;
  }

  return total;
}

function getCachedDiffs(threadId: string): Map<string, LoadedDiff> | undefined {
  const hit = diffCache.get(threadId);
  if (!hit) return undefined;
  diffCache.delete(threadId);
  diffCache.set(threadId, hit);

  return hit.diffs;
}

function setCachedDiffs(
  threadId: string,
  diffs: Map<string, LoadedDiff>,
): void {
  const prev = diffCache.get(threadId);

  if (prev) {
    diffCacheBytes -= prev.bytes;
    diffCache.delete(threadId);
  }

  const bytes = diffMapBytes(diffs);
  diffCache.set(threadId, {diffs, bytes});
  diffCacheBytes += bytes;

  for (const [k, v] of diffCache) {
    if (
      diffCache.size <= MAX_DIFF_CACHE_THREADS &&
      diffCacheBytes <= MAX_DIFF_CACHE_BYTES
    )
      break;
    if (k === threadId) continue;
    diffCache.delete(k);
    diffCacheBytes -= v.bytes;
  }
}

/** How long edits must pause before diffs reload, so a run of edits loads once instead of once per edit. */
const RELOAD_DELAY_MS = 400;

const EMPTY_DIFFS = new Map<string, LoadedDiff>();

/** Each changed file's before and after text, loaded once for the review page and the sidebar's tree. */
export function useFileDiffs(
  threadId: string | null,
  changes: FileChange[],
  /** Changes when HEAD moves, e.g. after a commit, so the diffs load again. */
  version = 0,
  /** When false (neither ChangesPage nor SourceControl is visible), defer loading until opened. */
  enabled = true,
): Map<string, LoadedDiff> {
  const [entry, setEntry] = useState<{
    threadId: string | null;
    diffs: Map<string, LoadedDiff>;
  }>(() => ({
    threadId,
    diffs: (threadId && getCachedDiffs(threadId)) || EMPTY_DIFFS,
  }));

  // Each file's edit count: another edit to a listed file changes its hunks, not its path, and should load it again.
  // A file the thread didn't edit has no hunks; git's line counts for it change instead.
  const signature = changes
    .map(c => `${c.hunks.length}:${c.additions}:${c.deletions}\t${c.path}`)
    .join('\n');

  // Another thread's diffs may hold the same paths with different text, so they're never shown here.
  const diffs =
    !threadId || !signature
      ? EMPTY_DIFFS
      : entry.threadId === threadId
        ? entry.diffs
        : getCachedDiffs(threadId) || EMPTY_DIFFS;

  /** What the last load covered, so the next one fetches only the files edited since. */
  const loaded = useRef<{
    threadId: string | null;
    version: number;
    edits: Map<string, string>;
  }>({threadId: null, version, edits: new Map()});

  useEffect(() => {
    if (!threadId || !signature) {
      loaded.current = {threadId, version, edits: new Map()};

      return;
    }

    if (!enabled) return;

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
            const next = new Map(getCachedDiffs(threadId) ?? []);
            stale.forEach((path, i) => next.set(path, ds[i]!));
            // Files the thread no longer lists drop out.
            for (const path of next.keys())
              if (!current.has(path)) next.delete(path);
            setCachedDiffs(threadId, next);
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
  }, [threadId, signature, version, enabled]);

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
