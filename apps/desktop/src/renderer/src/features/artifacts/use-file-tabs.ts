import type {ChangeStage} from '@n8n-loop/protocol/host-api/types';
import {useCallback, useMemo} from 'react';

import {isTabOf, useKeptByKey} from '@/lib/kept-tabs';

import {adoptDrafts} from './file-drafts';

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
  /** Shows the checkout's staged or unstaged change to the file, or what the branch committed to it, instead of the file. */
  diff?: ChangeStage;
  /** What a branch diff compares with. */
  base?: string;
  /** Opened by a click in the file tree: the next file picked there takes this tab's place instead of adding one. */
  fromTree?: boolean;
  /** No file yet: it says to pick one in the file tree, and the first one picked takes its place. */
  pick?: boolean;
}

const PREFIX = 'file:';
export const fileTabId = (
  path: string,
  diff?: ChangeStage,
  base?: string,
): string =>
  PREFIX + (diff ? `${diff}:` : '') + (base ? `${base}:` : '') + path;
export const isFileTabId = (id: string): boolean => id.startsWith(PREFIX);
/** The tab waiting for a file to be picked in the file tree; no file's path is empty, so it can't clash. */
const PICK_ID = fileTabId('');

const isFileTab = (v: unknown): v is FileTab =>
  isTabOf('file')(v) && typeof (v as FileTab).path === 'string';

/** The file tabs open in each thread, kept across restarts, like artifact tabs. */
export function useFileTabs(threadId: string | null) {
  const [byThread, setByThread] = useKeptByKey('rokura.fileTabs', isFileTab);

  const update = useCallback(
    (fn: (tabs: FileTab[]) => FileTab[]) => {
      if (!threadId) return;
      setByThread(prev =>
        new Map(prev).set(threadId, fn(prev.get(threadId) ?? [])),
      );
    },
    [threadId, setByThread],
  );

  const tabs = useMemo(
    () => (threadId ? (byThread.get(threadId) ?? []) : []),
    [byThread, threadId],
  );

  /**
   * Opens a file's tab, or with `diff` a tab of its staged or unstaged change or, against `base`, of what the branch
   * committed to it; or finds the open one. Returns its id. A file picked in the file tree replaces the tab the tree
   * opened last, in its place, so browsing the tree doesn't pile up tabs; tabs opened from anywhere else are kept.
   * Opening the tree's tab from elsewhere keeps it from being replaced.
   */
  const open = useCallback(
    (
      path: string,
      {
        from,
        diff,
        base,
      }: {from?: 'tree'; diff?: ChangeStage; base?: string} = {},
    ): string => {
      const id = fileTabId(path, diff, base);
      const name = path.split('/').filter(Boolean).at(-1) ?? path;
      // A partly staged file can have both open, and its branch diff too.
      const title =
        diff === 'staged'
          ? `${name} (staged)`
          : diff === 'branch'
            ? `${name} (vs ${base})`
            : name;

      const fromTree = from === 'tree';
      update(list => {
        const existing = list.find(t => t.id === id);
        if (existing && fromTree) return list.filter(t => !t.pick);
        if (existing)
          return existing.fromTree
            ? list.map(t => (t.id === id ? {...t, fromTree: false} : t))
            : list;

        const tab: FileTab = {
          kind: 'file',
          id,
          path,
          title,
          diff,
          base,
          fromTree,
        };

        // The waiting tab is taken first; then the tab the tree opened last.
        const waiting = list.findIndex(t => t.pick);
        const previous = !fromTree
          ? -1
          : waiting !== -1
            ? waiting
            : list.findIndex(t => t.fromTree);

        return previous === -1
          ? [...list, tab]
          : list.map((t, i) => (i === previous ? tab : t));
      });

      return id;
    },
    [update],
  );

  /** Opens the tab that waits for a file from the file tree, or finds the open one; returns its id. */
  const openPicker = useCallback((): string => {
    update(list =>
      list.some(t => t.id === PICK_ID)
        ? list
        : [
            ...list,
            {
              kind: 'file',
              id: PICK_ID,
              path: '',
              title: 'Pick a file',
              fromTree: true,
              pick: true,
            },
          ],
    );

    return PICK_ID;
  }, [update]);

  const close = useCallback(
    (id: string) => update(list => list.filter(t => t.id !== id)),
    [update],
  );

  /** Moves one key's tabs to another, ahead of any it has: a new thread's page to the thread it started. */
  const adopt = useCallback(
    (from: string, to: string) => {
      adoptDrafts(from, to);
      setByThread(prev => {
        const moving = prev.get(from);
        if (!moving?.length) return prev;
        const next = new Map(prev);
        next.delete(from);
        const kept = prev.get(to) ?? [];

        return next.set(to, [
          ...moving.filter(t => !kept.some(k => k.id === t.id)),
          ...kept,
        ]);
      });
    },
    [setByThread],
  );

  return {tabs, open, openPicker, close, adopt};
}
