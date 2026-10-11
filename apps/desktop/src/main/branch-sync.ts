import { existsSync } from "node:fs";
import type { AppContext } from "./app-context";
import { currentBranch, repoRoot } from "./git";
import type { StoredProject } from "./stores/workspace-store";
import { branchesToRecord, rehome } from "./thread-branches";

/** Projects with a worktree operation under way. Their checkouts are mid-change, so nothing reads them as settled. */
export const moving = new Set<string>();

/** The git repositories among the project's folders, each once. */
export async function gitRoots(p: StoredProject): Promise<string[]> {
  const roots = new Set<string>();
  for (const a of p.artifacts) {
    const root = existsSync(a.path) ? await repoRoot(a.path) : null;
    if (root) roots.add(root);
  }
  return [...roots];
}

/** Moves threads to where their branch is checked out; returns the ones that moved. Reads only what is stored. */
export function rehomeThreads(ctx: AppContext, projectId: string, main: string | null): string[] {
  const { store } = ctx;
  const worktrees = (store.project(projectId)?.worktrees ?? []).map((w) => ({
    id: w.id,
    branch: w.repos[0]?.branch ?? null,
  }));
  const threads = store.threads.filter((t) => t.projectId === projectId);
  const moves = rehome(threads, main, worktrees);
  const to = new Map<string | null, string[]>();
  for (const [id, target] of moves) to.set(target, [...(to.get(target) ?? []), id]);
  for (const [target, ids] of to) store.setThreadsWorktree(ids, target);
  const moved = [...moves.keys()];
  for (const id of moved) ctx.threads.invalidate(id);
  return moved;
}

/**
 * Brings the app's record in line with what git says. Branches can be checked out from outside the app, or by an
 * agent, and the record would otherwise keep pointing threads at the wrong folder. Each thread's branch is noted
 * first, then the worktrees' branches are read from their folders, then threads follow their branch.
 */
export async function reconcile(ctx: AppContext, projectId: string): Promise<boolean> {
  if (moving.has(projectId)) return false;
  const { store } = ctx;
  const project = store.project(projectId);
  if (!project) return false;
  const roots = await gitRoots(project);
  if (!roots[0]) return false;
  const main = await currentBranch(roots[0]);
  const actual = new Map<string, (string | null)[]>();
  for (const w of project.worktrees ?? []) {
    actual.set(
      w.id,
      await Promise.all(w.repos.map((r) => (existsSync(r.path) ? currentBranch(r.path) : Promise.resolve(null)))),
    );
  }
  // Another operation may have started while git was being read; what was read could be half way through it.
  if (moving.has(projectId)) return false;

  let changed = false;
  // The folder moved to another branch, and not through the app (which notes where it put the folder): a terminal, or
  // an agent's `git checkout -b`. Its threads carry on there, so they go along, unless a worktree now has their branch.
  // A switch made in the app leaves them on their branch, waiting for it to come back.
  const last = project.folderBranch;
  if (last !== main) {
    const heldByWorktree = [...actual.values()].some((branches) => branches[0] === last);
    if (last && main && !heldByWorktree) {
      const follow = store.threads.filter((t) => t.projectId === projectId && !t.worktreeId && t.branch === last);
      store.setThreadBranches(new Map(follow.map((t) => [t.id, main])));
      if (follow.length) changed = true;
    }
    // On a branch again, the folder isn't showing a worktree any more.
    store.setFolderState(projectId, main, main ? undefined : project.showing);
  }
  const stored = (project.worktrees ?? []).map((w) => ({ id: w.id, branch: w.repos[0]?.branch ?? null }));
  const pins = branchesToRecord(
    store.threads.filter((t) => t.projectId === projectId),
    main,
    stored,
  );
  if (pins.size > 0) {
    store.setThreadBranches(pins);
    changed = true;
  }
  for (const w of project.worktrees ?? []) {
    const now = actual.get(w.id) ?? [];
    const repos = w.repos.map((r, i) => {
      const branch = now[i];
      if (!branch || branch === r.branch) return r;
      return { ...r, branch, baseBranch: r.baseBranch === branch ? null : r.baseBranch };
    });
    if (repos.some((r, i) => r !== w.repos[i])) {
      store.updateWorktreeRepos(projectId, w.id, repos);
      changed = true;
    }
  }
  if (rehomeThreads(ctx, projectId, main).length > 0) changed = true;
  if (changed) {
    ctx.broadcastWorkspace();
    ctx.broadcastSession();
  }
  return changed;
}
