import {join, posix} from 'node:path';

import {
  type Placement,
  type WorktreeRepo,
  worktreeCopyPatterns,
} from '@n8n-loop/protocol/host-api/types';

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
  /** Patterns of ignored files new worktrees copy from the main checkout: the account-wide ones, as the project says. */
  copy: readonly string[];
  /** What the main checkout is called: Local or Cloud. */
  label: string;
}

/** The machine for a placement in a project. Cloud's needs the project's Cloud set up. */
export function placeMachine(
  ctx: Pick<AppContext, 'env' | 'cloud' | 'settings'>,
  p: StoredProject,
  placement: Placement = 'local',
): PlaceMachine {
  const copy = worktreeCopyPatterns(ctx.settings.worktreeCopy, p.worktreeCopy);

  if (placement === 'local') {
    return {
      placement,
      g: localRepos,
      roots: () => gitRoots(p),
      dirFor: id => join(ctx.env.dataDir, 'worktrees', p.id, id),
      copy,
      label: 'Local',
    };
  }

  if (!p.cloud && !ctx.env.cloudOnly)
    throw new Error("This project's Cloud isn't set up yet.");
  const c = ctx.cloud.git(p.id);

  return {
    placement,
    g: c.g,
    roots: async () => {
      const checks = await Promise.all(
        c.roots.map(async r =>
          (await c.g.host.exists(posix.join(r, '.git'))) ? r : null,
        ),
      );

      return checks.filter((r): r is string => r !== null);
    },
    dirFor: id => posix.join(c.worktreesDir, id),
    copy,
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
  const read = await Promise.all(
    roots.map(root =>
      Promise.all([g.currentBranch(root), g.defaultBranch(root)]),
    ),
  );

  return roots.flatMap((root, i) => {
    const [branch, base] = read[i]!;
    if (!branch) return [];

    return [
      {
        repoRoot: root,
        path: root,
        branch,
        baseBranch: base && base !== branch ? base : null,
      },
    ];
  });
}
