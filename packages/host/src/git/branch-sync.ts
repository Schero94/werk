import type {AppContext} from '../app-context';
import type {StoredProject} from '../stores/workspace-store';
import {type Git, localRepos} from './git';
import {GitLocks} from './git-locks';

/** The git repositories among the project's folders, each once. */
export async function gitRoots(
  p: StoredProject,
  g: Git = localRepos,
): Promise<string[]> {
  const found = await Promise.all(
    p.sources.map(async a =>
      a.kind === 'folder' && (await g.exists(a.path))
        ? g.repoRoot(a.path)
        : null,
    ),
  );

  // A Set keeps the folders' order, each repository once.
  return [...new Set(found.filter((r): r is string => Boolean(r)))];
}

/**
 * Notes the branches the project's worktrees have checked out, which can change outside the app (a terminal, or an
 * agent's `git checkout -b`). Only the labels change: threads belong to their place, not to a branch, so none move.
 */
export async function refreshWorktreeBranches(
  ctx: AppContext,
  projectId: string,
  g: Git = localRepos,
  placement: 'local' | 'cloud' = 'local',
): Promise<boolean> {
  // A project with a worktree operation under way has checkouts mid-change, so nothing reads them as settled.
  const moving = () =>
    ctx.gitLocks.busy(GitLocks.project(projectId, placement));

  if (moving()) return false;
  const {store} = ctx;
  const project = store.project(projectId);
  const worktrees = (project?.worktrees ?? []).filter(
    w => (w.placement ?? 'local') === placement,
  );

  if (!worktrees.length) return false;
  // All at once: reading a branch is quick, but one worktree after another adds up across dozens.
  const actual = new Map<string, (string | null)[]>(
    await Promise.all(
      worktrees.map(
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
  if (moving()) return false;

  let changed = false;

  for (const w of worktrees) {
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
