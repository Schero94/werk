import type {Checkout, SharedChoice} from '@n8n-loop/protocol/host-api/inputs';
import type {
  AgentStaging,
  GitState,
  SharedFile,
} from '@n8n-loop/protocol/host-api/types';
import {useCallback, useEffect, useRef, useState} from 'react';

import {host, local} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

import type {FileChange} from './file-changes';

export type GitErrorAction =
  | 'commit'
  | 'push'
  | 'pull'
  | 'agent'
  | 'discard'
  | 'stage';

export interface GitError {
  action: GitErrorAction;
  message: string;
}

export interface GitActions {
  state: GitState | null;
  /** Git hasn't answered yet for the thread's changed files, so what's committed or pushed isn't known. */
  loading: boolean;
  busy: GitErrorAction | null;
  error: GitError | null;
  clearError: () => void;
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
  /** Brings in the upstream's commits, combined with unpushed ones as the user's git settings say; false when it failed. */
  pull: () => Promise<boolean>;
  /**
   * Throws away the uncommitted changes in these files, or with 'unstaged' only what isn't staged; returns the paths left
   * as they were, or null when it failed.
   */
  discard: (files: string[], stage?: 'unstaged') => Promise<string[] | null>;
  /** Puts these files in the git index, or takes them out; false when it failed. */
  stage: (files: string[]) => Promise<boolean>;
  unstage: (files: string[]) => Promise<boolean>;
  /** Commits whatever is staged; false when it failed, or nothing was staged. */
  commitStaged: (message: string) => Promise<boolean>;
  /** Loads the git state and diffs again, after HEAD moved (a branch switch) outside the panel's own actions. */
  refresh: () => Promise<boolean>;
  /** Bumps after a commit, so diffs against HEAD load again. */
  version: number;
  /** Bumps whenever the git index may have changed: through the panel, a commit included, or outside the app. */
  indexVersion: number;
}

/** Each thread's or checkout's last known git state, so switching back shows it at once instead of the previous one's. */
const stateCache = new Map<string, GitState | null>();

/** How long edits must pause before git is asked again, so a run of edits refreshes once. */
const REFRESH_DELAY_MS = 400;

/** How often git is asked again while the window shows, for anything the checkout's watch missed. */
const SAFETY_REFRESH_MS = 60_000;

/**
 * Counts changes to what git status shows in the checkout (files, the index, branches), however they were made: a
 * terminal, an agent's shell, another app. Only while the window shows; shown again, it catches up. 0 on a remote host.
 */
function useCheckoutWatch(at: Checkout | null): number {
  const [changes, setChanges] = useState(0);

  useEffect(() => {
    const api = local();
    if (!at || !api) return;
    const bump = () => setChanges(n => n + 1);
    const off = api.onCheckoutChanged(bump);
    const watch = () =>
      document.hidden
        ? api.unwatchCheckout().catch(() => {})
        : api.watchCheckout(at).catch(() => {});

    const shown = () => {
      void watch();
      if (!document.hidden) bump();
    };

    void watch();
    document.addEventListener('visibilitychange', shown);
    const timer = setInterval(
      () => !document.hidden && bump(),
      SAFETY_REFRESH_MS,
    );

    return () => {
      off();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', shown);
      void api.unwatchCheckout().catch(() => {});
    };
  }, [at]);

  return changes;
}

/**
 * Whether the thread's changed files are committed and pushed, and the actions that get them there. Before a new
 * thread starts, `at` is its checkout: there are no files of its own, but the checkout's can be staged, committed,
 * pushed, pulled and discarded.
 */
export function useGitState(
  at: Checkout | null,
  changes: FileChange[],
  running: boolean,
  warnShared: boolean,
): GitActions {
  const threadId = typeof at === 'string' ? at : null;
  const key =
    at && (typeof at === 'string' ? at : `${at.projectId}:${at.worktreeId}`);

  const [entry, setEntry] = useState<{
    key: string | null;
    state: GitState | null;
  }>(() => ({key, state: (key && stateCache.get(key)) || null}));

  // Until the new thread's state arrives, show what it was last time, never the thread before's.
  const state =
    entry.key === key ? entry.state : (key && stateCache.get(key)) || null;

  const setState = useCallback(
    (s: GitState | null) => {
      if (key) stateCache.set(key, s);
      setEntry({key, state: s});
    },
    [key],
  );

  const [busy, setBusy] = useState<GitActions['busy']>(null);
  const [error, setError] = useState<GitError | null>(null);
  const clearError = useCallback(() => setError(null), []);
  const [version, setVersion] = useState(0);
  const [indexVersion, setIndexVersion] = useState(0);
  const outside = useCheckoutWatch(at);
  const paths = changes.map(c => c.path).join('\n');
  const edits = changes.reduce((n, c) => n + c.hunks.length, 0);
  const shownThread = useRef<string | null>(null);
  // The thread and paths git last answered for, so a first answer still on its way can be told from a failed one.
  const asked = `${threadId}\n${paths}`;
  const [answered, setAnswered] = useState<string | null>(null);

  // Clear a previous thread/checkout's error only when switching away, never on background checkout refreshes
  // (e.g. a failing pre-commit hook touching files would otherwise wipe its own error via the file watcher).
  useEffect(() => {
    setError(null);
  }, [key]);

  useEffect(() => {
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
    // `edits`, `running` and `outside` only trigger a refresh.
  }, [threadId, paths, edits, running, outside, setState, asked]);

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
        setError({action: 'commit', message: ipcErrorMessage(err)});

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
        setError({action: 'agent', message: ipcErrorMessage(err)});

        return null;
      } finally {
        setBusy(null);
      }
    },
    [threadId, paths],
  );

  const push = useCallback(async () => {
    if (!at) return;
    setBusy('push');
    setError(null);

    try {
      setState(await host.pushChanges(at, paths ? paths.split('\n') : []));
    } catch (err) {
      setError({action: 'push', message: ipcErrorMessage(err)});
    } finally {
      setBusy(null);
    }
  }, [at, paths, setState]);

  const pull = useCallback(async () => {
    if (!at) return false;
    setBusy('pull');
    setError(null);

    try {
      setState(await host.pullChanges(at, paths ? paths.split('\n') : []));

      // Pulled commits leave the unpushed count alone, so the branch log needs telling.
      setVersion(v => v + 1);

      return true;
    } catch (err) {
      setError({action: 'pull', message: ipcErrorMessage(err)});

      return false;
    } finally {
      setBusy(null);
    }
  }, [at, paths, setState]);

  const discard = useCallback(
    async (files: string[], stage?: 'unstaged') => {
      if (!at) return null;
      setBusy('discard');
      setError(null);

      try {
        const skipped = await host.discardChanges(at, files, stage);
        if (threadId && paths)
          setState(await host.getGitState(threadId, paths.split('\n')));
        setVersion(v => v + 1);

        return skipped;
      } catch (err) {
        setError({action: 'discard', message: ipcErrorMessage(err)});

        return null;
      } finally {
        setBusy(null);
      }
    },
    [at, threadId, paths, setState],
  );

  /** Runs an index change, then refreshes what the index and a commit move: git state, and with a commit, the diffs. */
  const changeIndex = useCallback(
    async (work: (at: Checkout) => Promise<unknown>, commit = false) => {
      if (!at) return false;
      const action: GitErrorAction = commit ? 'commit' : 'stage';
      setBusy(action);
      setError(null);

      try {
        await work(at);
        if (threadId && paths)
          setState(await host.getGitState(threadId, paths.split('\n')));
        if (commit) setVersion(v => v + 1);
        setIndexVersion(v => v + 1);

        return true;
      } catch (err) {
        setError({action, message: ipcErrorMessage(err)});

        return false;
      } finally {
        setBusy(null);
      }
    },
    [at, threadId, paths, setState],
  );

  const stage = useCallback(
    (files: string[]) => changeIndex(a => host.stagePaths(a, files)),
    [changeIndex],
  );

  const unstage = useCallback(
    (files: string[]) => changeIndex(a => host.unstagePaths(a, files)),
    [changeIndex],
  );

  const commitStaged = useCallback(
    (message: string) => changeIndex(a => host.commitStaged(a, message), true),
    [changeIndex],
  );

  const refresh = useCallback(
    () => changeIndex(async () => undefined, true),
    [changeIndex],
  );

  return {
    state,
    loading,
    busy,
    error,
    clearError,
    warnShared,
    commit,
    sharedChanges,
    stageForAgent,
    push,
    pull,
    discard,
    stage,
    unstage,
    commitStaged,
    refresh,
    version,
    indexVersion: indexVersion + outside,
  };
}
