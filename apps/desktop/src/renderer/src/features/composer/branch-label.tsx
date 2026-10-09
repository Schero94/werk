import type { Project } from "@shared/types";
import { useEffect, useState } from "react";
import { BranchIcon } from "@/components/icons";

/** The branch the thread works on: its worktree's branch, or what the project's main checkout has checked out. */
export function BranchLabel({ project, worktreeId }: { project: Project | undefined; worktreeId: string | null }) {
  const projectId = project?.id;
  const worktreeBranch = worktreeId ? project?.worktrees.find((w) => w.id === worktreeId)?.repos[0]?.branch : undefined;
  const [mainBranch, setMainBranch] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId || worktreeId) return;
    let live = true;
    const load = () =>
      window.rokura
        .getWorktreeStatus(projectId)
        .then((s) => live && setMainBranch(s.branch))
        .catch(() => undefined);
    load();
    window.addEventListener("focus", load);
    return () => {
      live = false;
      window.removeEventListener("focus", load);
    };
  }, [projectId, worktreeId]);

  const branch = worktreeId ? worktreeBranch : mainBranch;
  if (!branch) return null;
  return (
    <span
      className="flex min-w-0 items-center gap-1 text-[12.5px] text-muted-ink"
      title={worktreeId ? `Worktree on ${branch}` : `Current branch: ${branch}`}
    >
      <BranchIcon size={12} className="shrink-0" />
      <span className="truncate">{branch}</span>
    </span>
  );
}
