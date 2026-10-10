import type { FileDiff, PullDetail, PullFile, PullList, PullRole, Workspace } from "@shared/types";
import { useCallback, useEffect, useRef, useState } from "react";
import { ipcErrorMessage } from "@/lib/ipc-error";

const PROJECT_KEY = "rokura.githubProject";
const PULL_KEY = "rokura.githubPull";

export interface PullRef {
  repo: string;
  number: number;
}

export type RoleFilter = "all" | PullRole;

const samePull = (a: PullRef | null, b: PullRef | null) => a?.repo === b?.repo && a?.number === b?.number;

function loadPull(): PullRef | null {
  try {
    const ref = JSON.parse(localStorage.getItem(PULL_KEY) ?? "null") as PullRef | null;
    return ref && typeof ref.repo === "string" && typeof ref.number === "number" ? ref : null;
  } catch {
    return null;
  }
}

/** The GitHub section's state: which project's pull requests are listed, the list, and the one open. */
export function useGithub(workspace: Workspace | null, active: boolean) {
  const [projectId, setProjectId] = useState(() => localStorage.getItem(PROJECT_KEY));
  const projects = workspace?.projects ?? [];
  const project =
    projects.find((p) => p.id === projectId) ??
    projects.find((p) => p.id === workspace?.activeProjectId) ??
    projects[0];
  const [list, setList] = useState<PullList | null>(null);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<RoleFilter>("all");
  const [selected, setSelected] = useState<PullRef | null>(loadPull);
  // Where the open pull request's file tree goes: the sidebar renders it, the pull request page fills it.
  const [treeSlot, setTreeSlot] = useState<HTMLElement | null>(null);
  const request = useRef(0);

  const reload = useCallback(async () => {
    if (!project) return setList(null);
    const id = ++request.current;
    setLoading(true);
    try {
      const next = await window.rokura.githubPulls(project.id);
      if (id === request.current) setList(next);
    } catch (err) {
      if (id === request.current) setList({ repos: [], pulls: [], error: ipcErrorMessage(err) });
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [project]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a different project or coming back to the section reloads
  useEffect(() => {
    if (active) void reload();
  }, [active, project?.id]);

  const chooseProject = (id: string) => {
    localStorage.setItem(PROJECT_KEY, id);
    setProjectId(id);
    setList(null);
  };
  const open = (ref: PullRef | null) => {
    if (ref) localStorage.setItem(PULL_KEY, JSON.stringify(ref));
    else localStorage.removeItem(PULL_KEY);
    setSelected(ref);
  };

  return {
    project,
    chooseProject,
    list,
    loading,
    reload,
    filter,
    setFilter,
    selected,
    open,
    isOpen: samePull,
    treeSlot,
    setTreeSlot,
  };
}

export type Github = ReturnType<typeof useGithub>;

/** One pull request in full. Reloading keeps the last one shown until the new one arrives. */
export function usePull(ref: PullRef | null) {
  const [detail, setDetail] = useState<PullDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const request = useRef(0);
  const repo = ref?.repo;
  const number = ref?.number;

  const reload = useCallback(async () => {
    if (!repo || !number) return;
    const id = ++request.current;
    setLoading(true);
    try {
      const next = await window.rokura.githubPull(repo, number);
      if (id !== request.current) return;
      setDetail(next);
      setError(null);
    } catch (err) {
      if (id === request.current) setError(ipcErrorMessage(err));
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [repo, number]);

  useEffect(() => {
    setDetail(null);
    setError(null);
    void reload();
  }, [reload]);

  return { detail, setDetail, error, loading, reload };
}

export type LoadedPullDiff = Pick<FileDiff, "original" | "modified"> | { error: string };

/** How many file reads run at once, so a large pull request doesn't fire hundreds of requests together. */
const PARALLEL = 6;

/** The two sides of each changed file, read when a file card first asks for them. */
export function usePullDiffs(detail: PullDetail | null) {
  const [diffs, setDiffs] = useState<Map<string, LoadedPullDiff>>(() => new Map());
  const asked = useRef(new Set<string>());
  const queue = useRef<PullFile[]>([]);
  const running = useRef(0);
  const key = detail ? `${detail.repo}#${detail.number}@${detail.headSha}:${detail.mergeBaseSha}` : "";
  const generation = useRef(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: new commits (a new key) read the files again
  useEffect(() => {
    generation.current++;
    asked.current = new Set();
    queue.current = [];
    running.current = 0;
    setDiffs(new Map());
  }, [key]);

  const pump = useCallback(() => {
    if (!detail) return;
    const gen = generation.current;
    while (running.current < PARALLEL && queue.current.length) {
      const file = queue.current.shift()!;
      running.current++;
      window.rokura
        .githubFileDiff(detail.repo, {
          path: file.path,
          previousPath: file.previousPath,
          status: file.status,
          baseSha: detail.mergeBaseSha,
          headSha: detail.headSha,
        })
        .then((d): LoadedPullDiff => ({ original: d.original, modified: d.modified }))
        .catch((err): LoadedPullDiff => ({ error: ipcErrorMessage(err) }))
        .then((d) => {
          if (gen !== generation.current) return;
          running.current--;
          setDiffs((prev) => new Map(prev).set(file.path, d));
          pump();
        });
    }
  }, [detail]);

  const want = useCallback(
    (file: PullFile) => {
      if (asked.current.has(file.path) || file.binary) return;
      asked.current.add(file.path);
      queue.current.push(file);
      pump();
    },
    [pump],
  );

  return { diffs, want };
}
