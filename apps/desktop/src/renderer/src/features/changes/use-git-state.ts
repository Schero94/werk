import type {SharedChoice} from '@n8n-loop/protocol/host-api/inputs';
import type {
  AgentStaging,
  GitState,
  SharedFile,
} from '@n8n-loop/protocol/host-api/types';
import {useCallback, useEffect, useRef, useState} from 'react';

import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

import type {FileChange} from './file-changes';

export interface GitActions {
  state: GitState | null;
  /** Git hasn't answered yet for the thread's changed files, so what's committed or pushed isn't known. */
  loading: boolean;
  busy: 'commit' | 'push' | 'agent' | 'discard' | null;
  error: string | null;
  /** Whether the project asks what to do with files other threads changed too before committing them. */
  warnShared: boolean;
  commit: (message: string, shared?: SharedChoice) => Promise<boolean>;
  /** The changed files other threads changed too; empty when that can't be told. */
  sharedChanges: () => Promise<SharedFile[]>;
  /**
   * Stages what a commit would take, for the agent to commit; null when it failed. Without `others`, changes staged
   * already come back in `otherStaged` and nothing is staged.
   */
  stageForAgent: (
    shared: SharedChoice,
    others?: 'include' | 'unstage',
  ) => Promise<AgentStaging | null>;
  push: () => Promise<void>;
  /** Throws away the uncommitted changes in these files; returns the paths left as they were, or null when it failed. */
  discard: (files: string[]) => Promise<string[] | null>;
  /** Bumps after a commit, so diffs against HEAD load again. */
  version: number;
}

/** Each thread's last known git state, so switching back shows it at once instead of the previous thread's. */
const stateCache = new Map<string, GitState | null>();

/** How long edits must pause before git is asked again, so a run of edits refreshes once. */
const REFRESH_DELAY_MS = 400;

/** Whether the thread's changed files are committed and pushed, and the actions that get them there. */
export function useGitState(
  threadId: string | null,
  changes: FileChange[],
  running: boolean,
  warnShared: boolean,
): GitActions {
  const [entry, setEntry] = useState<{
    threadId: string | null;
    state: GitState | null;
  }>(() => ({
    threadId,
    state: (threadId && stateCache.get(threadId)) || null,
  }));

  // Until the new thread's state arrives, show what it was last time, never the thread before's.
  const state =
    entry.threadId === threadId
      ? entry.state
      : (threadId && stateCache.get(threadId)) || null;

  const setState = useCallback(
    (s: GitState | null) => {
      if (threadId) stateCache.set(threadId, s);
      setEntry({threadId, state: s});
    },
    [threadId],
  );

  const [busy, setBusy] = useState<GitActions['busy']>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const paths = changes.map(c => c.path).join('\n');
  const edits = changes.reduce((n, c) => n + c.hunks.length, 0);
  const shownThread = useRef<string | null>(null);
  // The thread and paths git last answered for, so a first answer still on its way can be told from a failed one.
  const asked = `${threadId}\n${paths}`;
  const [answered, setAnswered] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    if (!threadId || !paths) return setState(null);
    let live = true;
    const refresh = () =>
      host
        .getGitState(threadId, paths.split('\n'))
        .then(
          s => s,
          () => null,
        )
        .then(s => {
          if (!live) return;
          setState(s);
          setAnswered(asked);
        });

    // A thread just opened refreshes at once; edits during a turn wait for a pause.
    const opened = shownThread.current !== threadId;
    shownThread.current = threadId;
    const timer = setTimeout(refresh, opened ? 0 : REFRESH_DELAY_MS);
    // The user may commit or push outside the app; pick that up when they come back to it.
    window.addEventListener('focus', refresh);

    return () => {
      live = false;
      clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
    // `edits` and `running` only trigger a refresh.
  }, [threadId, paths, edits, running, setState, asked]);

  const loading =
    Boolean(threadId && paths) && state === null && answered !== asked;

  const commit = useCallback(
    async (message: string, shared?: SharedChoice) => {
      if (!threadId || !paths) return false;
      setBusy('commit');
      setError(null);

      try {
        setState(
          await host.commitChanges(
            threadId,
            paths.split('\n'),
            message,
            shared,
          ),
        );

        setVersion(v => v + 1);

        return true;
      } catch (err) {
        setError(ipcErrorMessage(err));

        return false;
      } finally {
        setBusy(null);
      }
    },
    [threadId, paths, setState],
  );

  const sharedChanges = useCallback(async () => {
    if (!threadId || !paths) return [];

    try {
      return await host.getSharedChanges(threadId, paths.split('\n'));
    } catch {
      return [];
    }
  }, [threadId, paths]);

  const stageForAgent = useCallback(
    async (shared: SharedChoice, others?: 'include' | 'unstage') => {
      if (!threadId || !paths) return null;
      setBusy('agent');
      setError(null);

      try {
        return await host.stageForAgent(
          threadId,
          paths.split('\n'),
          shared,
          others,
        );
      } catch (err) {
        setError(ipcErrorMessage(err));

        return null;
      } finally {
        setBusy(null);
      }
    },
    [threadId, paths],
  );

  const push = useCallback(async () => {
    if (!threadId) return;
    setBusy('push');
    setError(null);

    try {
      setState(
        await host.pushChanges(threadId, paths ? paths.split('\n') : []),
      );
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }, [threadId, paths, setState]);

  const discard = useCallback(
    async (files: string[]) => {
      if (!threadId || !paths) return null;
      setBusy('discard');
      setError(null);

      try {
        const skipped = await host.discardChanges(threadId, files);
        setState(await host.getGitState(threadId, paths.split('\n')));
        setVersion(v => v + 1);

        return skipped;
      } catch (err) {
        setError(ipcErrorMessage(err));

        return null;
      } finally {
        setBusy(null);
      }
    },
    [threadId, paths, setState],
  );

  return {
    state,
    loading,
    busy,
    error,
    warnShared,
    commit,
    sharedChanges,
    stageForAgent,
    push,
    discard,
    version,
  };
}
