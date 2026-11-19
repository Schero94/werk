import {join, posix} from 'node:path';

import type {Placement, WorktreeRepo} from '@n8n-loop/protocol/host-api/types';

import type {AppContext} from '../app-context';
import {gitRoots} from '../git/branch-sync';
import {type Git, localRepos} from '../git/git';
import type {StoredProject} from '../stores/workspace-store';

/** The machine a place's checkouts are on: git there, its main checkouts, and where its worktrees go. */
export interface PlaceMachine {
  placement: Placement;
  g: Git;
  /** The repositories' main checkouts: Local's, or Cloud's on the project's machine. */
  roots: () => Promise<string[]>;
  dirFor: (worktreeId: string) => string;
  /** What the main checkout is called: Local or Cloud. */
  label: string;
}

/** The machine for a placement in a project. Cloud's needs the project's Cloud set up. */
export function placeMachine(
  ctx: Pick<AppContext, 'env' | 'cloud'>,
  p: StoredProject,
  placement: Placement = 'local',
): PlaceMachine {
  if (placement === 'local') {
    return {
      placement,
      g: localRepos,
      roots: () => gitRoots(p),
      dirFor: id => join(ctx.env.dataDir, 'worktrees', p.id, id),
      label: 'Local',
    };
  }

  if (!p.cloud) throw new Error("This project's Cloud isn't set up yet.");
  const c = ctx.cloud.git(p.id);

  return {
    placement,
    g: c.g,
    roots: async () => c.roots,
    dirFor: id => posix.join(c.worktreesDir, id),
    label: 'Cloud',
  };
}

export async function requireRoots(m: PlaceMachine): Promise<string[]> {
  const roots = await m.roots();
  if (roots.length === 0)
    throw new Error("None of this project's folders is a git repository.");

  return roots;
}

/** A main checkout's repos on their current branch, based on the default branch unless they are on it. */
export async function currentRepos(
  roots: string[],
  g: Git,
): Promise<WorktreeRepo[]> {
  const repos: WorktreeRepo[] = [];

  for (const root of roots) {
    const branch = await g.currentBranch(root);
    if (!branch) continue;
    const base = await g.defaultBranch(root);
    repos.push({
      repoRoot: root,
      path: root,
      branch,
      baseBranch: base && base !== branch ? base : null,
    });
  }

  return repos;
}

/** Uncommitted files across the repositories, for a checkout that isn't on a branch (`branchStatus` skips those). */
export async function uncommitted(roots: string[], g: Git): Promise<number> {
  let n = 0;
  for (const root of roots)
    n += (await g.changedFiles(root).catch(() => [])).length;

  return n;
}
