import type {AppContext} from './app-context';
import {type Git, localRepos} from './git';
import type {StoredProject} from './stores/workspace-store';

/** Projects with a worktree operation under way. Their checkouts are mid-change, so nothing reads them as settled. */
export const moving = new Set<string>();

/** The git repositories among the project's folders, each once. */
export async function gitRoots(
  p: StoredProject,
  g: Git = localRepos,
): Promise<string[]> {
  const roots = new Set<string>();

  for (const a of p.sources) {
    if (a.kind !== 'folder') continue;
    const root = (await g.exists(a.path)) ? await g.repoRoot(a.path) : null;
    if (root) roots.add(root);
  }

  return [...roots];
}

/**
 * Notes the branches the project's worktrees have checked out, which can change outside the app (a terminal, or an
 * agent's `git checkout -b`). Only the labels change: threads belong to their place, not to a branch, so none move.
 */
export async function refreshWorktreeBranches(
  ctx: AppContext,
  projectId: string,
  g: Git = localRepos,
): Promise<boolean> {
  if (moving.has(projectId)) return false;
  const {store} = ctx;
  const project = store.project(projectId);
  if (!project?.worktrees?.length) return false;
  // All at once: reading a branch is quick, but one worktree after another adds up across dozens.
  const actual = new Map<string, (string | null)[]>(
    await Promise.all(
      project.worktrees.map(
        async w =>
          [
            w.id,
            await Promise.all(
              w.repos.map(r =>
                g
                  .exists(r.path)
                  .then(e => (e ? g.currentBranch(r.path) : null)),
              ),
            ),
          ] as const,
      ),
    ),
  );

  // Another operation may have started while git was being read; what was read could be half way through it.
  if (moving.has(projectId)) return false;

  let changed = false;

  for (const w of project.worktrees) {
    const now = actual.get(w.id) ?? [];
    const repos = w.repos.map((r, i) => {
      const branch = now[i];
      if (!branch || branch === r.branch) return r;

      return {
        ...r,
        branch,
        baseBranch: r.baseBranch === branch ? null : r.baseBranch,
      };
    });

    if (repos.some((r, i) => r !== w.repos[i])) {
      store.updateWorktreeRepos(projectId, w.id, repos);
      changed = true;
    }
  }

  if (changed) ctx.broadcastWorkspace();

  return changed;
}
