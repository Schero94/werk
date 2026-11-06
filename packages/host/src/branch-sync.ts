import {existsSync} from 'node:fs';

import type {AppContext} from './app-context';
import {currentBranch, repoRoot} from './git';
import type {StoredProject} from './stores/workspace-store';

/** Projects with a worktree operation under way. Their checkouts are mid-change, so nothing reads them as settled. */
export const moving = new Set<string>();

/** The git repositories among the project's folders, each once. */
export async function gitRoots(p: StoredProject): Promise<string[]> {
  const roots = new Set<string>();

  for (const a of p.sources) {
    if (a.kind !== 'folder') continue;
    const root = existsSync(a.path) ? await repoRoot(a.path) : null;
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
): Promise<boolean> {
  if (moving.has(projectId)) return false;
  const {store} = ctx;
  const project = store.project(projectId);
  if (!project?.worktrees?.length) return false;
  const actual = new Map<string, (string | null)[]>();

  for (const w of project.worktrees) {
    actual.set(
      w.id,
      await Promise.all(
        w.repos.map(r =>
          existsSync(r.path) ? currentBranch(r.path) : Promise.resolve(null),
        ),
      ),
    );
  }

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
