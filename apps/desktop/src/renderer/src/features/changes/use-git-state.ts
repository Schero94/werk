import type { SharedChoice } from "@shared/inputs";
import type { AgentStaging, GitState, SharedFile } from "@shared/types";
import { useCallback, useEffect, useState } from "react";
import { ipcErrorMessage } from "@/lib/ipc-error";
import type { FileChange } from "./file-changes";

export interface GitActions {
  state: GitState | null;
  busy: "commit" | "push" | "agent" | null;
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
  stageForAgent: (shared: SharedChoice, others?: "include" | "unstage") => Promise<AgentStaging | null>;
  push: () => Promise<void>;
  /** Bumps after a commit, so diffs against HEAD load again. */
  version: number;
}

/** Whether the thread's changed files are committed and pushed, and the actions that get them there. */
export function useGitState(
  threadId: string | null,
  changes: FileChange[],
  running: boolean,
  warnShared: boolean,
): GitActions {
  const [state, setState] = useState<GitState | null>(null);
  const [busy, setBusy] = useState<GitActions["busy"]>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  const paths = changes.map((c) => c.path).join("\n");
  const edits = changes.reduce((n, c) => n + c.hunks.length, 0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `edits` and `running` only trigger a refresh
  useEffect(() => {
    setError(null);
    if (!threadId || !paths) return setState(null);
    let live = true;
    const refresh = () =>
      window.rokura
        .getGitState(threadId, paths.split("\n"))
        .then((s) => live && setState(s))
        .catch(() => live && setState(null));
    void refresh();
    // The user may commit or push outside the app; pick that up when they come back to it.
    window.addEventListener("focus", refresh);
    return () => {
      live = false;
      window.removeEventListener("focus", refresh);
    };
  }, [threadId, paths, edits, running]);

  const commit = useCallback(
    async (message: string, shared?: SharedChoice) => {
      if (!threadId || !paths) return false;
      setBusy("commit");
      setError(null);
      try {
        setState(await window.rokura.commitChanges(threadId, paths.split("\n"), message, shared));
        setVersion((v) => v + 1);
        return true;
      } catch (err) {
        setError(ipcErrorMessage(err));
        return false;
      } finally {
        setBusy(null);
      }
    },
    [threadId, paths],
  );

  const sharedChanges = useCallback(async () => {
    if (!threadId || !paths) return [];
    try {
      return await window.rokura.getSharedChanges(threadId, paths.split("\n"));
    } catch {
      return [];
    }
  }, [threadId, paths]);

  const stageForAgent = useCallback(
    async (shared: SharedChoice, others?: "include" | "unstage") => {
      if (!threadId || !paths) return null;
      setBusy("agent");
      setError(null);
      try {
        return await window.rokura.stageForAgent(threadId, paths.split("\n"), shared, others);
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
    setBusy("push");
    setError(null);
    try {
      setState(await window.rokura.pushChanges(threadId, paths ? paths.split("\n") : []));
    } catch (err) {
      setError(ipcErrorMessage(err));
    } finally {
      setBusy(null);
    }
  }, [threadId, paths]);

  return { state, busy, error, warnShared, commit, sharedChanges, stageForAgent, push, version };
}
