/**
 * Threads belong to a branch, not to a folder. Where a thread works is wherever git has that branch checked out:
 * the main folder or a worktree. These are the rules that work that out; they only look at names, so they can be
 * checked without git.
 */

export interface ThreadAt {
  id: string;
  /** The branch the thread works on; absent until it is first recorded. */
  branch?: string;
  /** The worktree it is in now, or absent for the main folder. */
  worktreeId?: string;
}

export interface WorktreeAt {
  id: string;
  /** The branch checked out in the worktree. */
  branch: string | null;
}

/** The branch a thread is on, for threads that don't have one recorded yet: whatever its current folder holds. */
export function branchesToRecord(
  threads: readonly ThreadAt[],
  main: string | null,
  worktrees: readonly WorktreeAt[],
): Map<string, string> {
  const out = new Map<string, string>();

  for (const t of threads) {
    if (t.branch) continue;
    const branch = t.worktreeId
      ? worktrees.find(w => w.id === t.worktreeId)?.branch
      : main;

    if (branch) out.set(t.id, branch);
  }

  return out;
}

/**
 * Where each thread should work given where the branches are checked out now, as worktree id (null for the main
 * folder), for the threads that are somewhere else. A thread whose branch isn't checked out anywhere stays put.
 */
export function rehome(
  threads: readonly ThreadAt[],
  main: string | null,
  worktrees: readonly WorktreeAt[],
): Map<string, string | null> {
  const moves = new Map<string, string | null>();

  for (const t of threads) {
    if (!t.branch) continue;
    const target =
      t.branch === main
        ? null
        : (worktrees.find(w => w.branch === t.branch)?.id ?? undefined);

    if (target === undefined) continue;
    if (target !== (t.worktreeId ?? null)) moves.set(t.id, target);
  }

  return moves;
}
