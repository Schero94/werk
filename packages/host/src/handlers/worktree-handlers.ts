import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {basename, join} from 'node:path';

import type {
  BranchChoice,
  WorktreeRepo,
  WorktreeResult,
  WorktreeStatus,
} from '@rokura/protocol/host-api/types';

import type {AppContext} from '../app-context';
import {gitRoots, moving, refreshWorktreeBranches} from '../branch-sync';
import * as conflicts from '../conflicts';
import type {Handlers} from '../dispatcher';
import {requireDesktop} from '../env';
import {
  allBranches,
  branchExists,
  changedFiles,
  currentBranch,
  defaultBranch,
  git,
  hasUpstream,
  listWorktrees,
  localBranches,
  remoteNames,
  splitRemoteRef,
} from '../git';
import {sandboxMounts} from '../sources';
import type {StoredProject} from '../stores/workspace-store';
import * as wt from '../worktrees';

type WorktreeHandlers = Pick<
  Handlers,
  | 'getWorktreeStatus'
  | 'createWorktree'
  | 'listBranches'
  | 'listLocalBranches'
  | 'checkoutLocal'
  | 'renameWorktree'
  | 'swapWithLocal'
  | 'openPlace'
  | 'syncWorktree'
  | 'syncCurrent'
  | 'pullCurrent'
  | 'mergeWorktree'
  | 'mergeCurrent'
  | 'removeWorktree'
  | 'getConflicts'
  | 'resolveConflict'
  | 'finishConflicts'
  | 'abortConflicts'
>;

/**
 * A project's threads work in places: Local (the project's own folders, `worktreeId` null) or one of its worktrees.
 * A thread stays in its place whatever branch the place has checked out; only removing a worktree, or the swap that
 * repairs an old layout, moves threads.
 */
export function worktreeHandlers(ctx: AppContext): WorktreeHandlers {
  const {store} = ctx;

  function project(id: string): StoredProject {
    const p = store.project(id);
    if (!p) throw new Error('Project not found.');

    return p;
  }

  function worktree(p: StoredProject, id: string) {
    const w = p.worktrees?.find(x => x.id === id);
    if (!w) throw new Error('Worktree not found.');

    return w;
  }

  const nameOf = (w: {name?: string; repos: WorktreeRepo[]}) =>
    w.name ?? w.repos[0]?.branch ?? 'the worktree';

  async function requireRoots(p: StoredProject): Promise<string[]> {
    const roots = await gitRoots(p);
    if (roots.length === 0)
      throw new Error("None of this project's folders is a git repository.");

    return roots;
  }

  /** The project's threads working in a worktree, or in Local with null. */
  function threadsIn(projectId: string, worktreeId: string | null) {
    return store.threads.filter(
      t => t.projectId === projectId && (t.worktreeId ?? null) === worktreeId,
    );
  }

  /** Files change under a thread that is mid-turn, so nothing moves while one runs. */
  function assertIdle(projectId: string, worktreeIds: (string | null)[]): void {
    for (const id of worktreeIds) {
      const running = threadsIn(projectId, id).find(
        t => ctx.threads.status(t.id) !== 'idle',
      );

      if (running)
        throw new Error(
          `"${running.title}" is still working. Wait for it to finish or stop it first.`,
        );
    }
  }

  async function exclusive<T>(
    projectId: string,
    fn: () => Promise<T>,
  ): Promise<T> {
    if (moving.has(projectId))
      throw new Error(
        'Another worktree operation on this project is still running.',
      );
    moving.add(projectId);

    try {
      return await fn();
    } finally {
      moving.delete(projectId);
    }
  }

  /** The git checkouts a place works in: the project's repositories, or the worktree's copies of them. */
  async function checkoutsOf(place: {
    projectId: string;
    worktreeId: string | null;
  }): Promise<string[]> {
    const p = project(place.projectId);

    return place.worktreeId
      ? worktree(p, place.worktreeId).repos.map(r => r.path)
      : gitRoots(p);
  }

  /** Runs a change to a place's conflicts, then says where they stand and refreshes what shows git state. */
  function onConflicts(
    place: {projectId: string; worktreeId: string | null},
    fn: (checkouts: string[]) => Promise<void>,
  ) {
    return exclusive(place.projectId, async () => {
      assertIdle(place.projectId, [place.worktreeId]);
      const checkouts = await checkoutsOf(place);

      try {
        await fn(checkouts);
      } finally {
        changed(threadsIn(place.projectId, place.worktreeId).map(t => t.id));
      }

      return conflicts.conflictState(checkouts);
    });
  }

  const dirFor = (projectId: string, worktreeId: string) =>
    join(ctx.env.dataDir, 'worktrees', projectId, worktreeId);

  /** Sessions rebuild so their sandbox points at the right folders; the sidebar and open thread follow. */
  function changed(threadIds: readonly string[]): void {
    for (const id of threadIds) ctx.threads.invalidate(id);
    ctx.broadcastWorkspace();
    ctx.broadcastSession();
  }

  /** Local's checkouts as repos on their current branch, based on the default branch unless they are on it. */
  async function currentRepos(roots: string[]): Promise<WorktreeRepo[]> {
    const repos: WorktreeRepo[] = [];

    for (const root of roots) {
      const branch = await currentBranch(root);
      if (!branch) continue;
      const base = await defaultBranch(root);
      repos.push({
        repoRoot: root,
        path: root,
        branch,
        baseBranch: base && base !== branch ? base : null,
      });
    }

    return repos;
  }

  const result = (
    message: string,
    parts: Partial<WorktreeResult> & {
      warnings?: string[];
      conflicts?: string[];
    } = {},
  ): WorktreeResult => ({
    message,
    warnings: [],
    conflicts: [],
    worktreeId: null,
    blocked: null,
    ...parts,
  });

  /** What an update from the base branch says, in the place named by `where`. */
  function synced(
    report: Awaited<ReturnType<typeof wt.syncWorktrees>>,
    where: string,
    done: string,
  ): WorktreeResult {
    const {blocked, ...rest} = report;

    if (report.conflicts.length) {
      return result(
        `The update hit conflicts. Resolve them in ${where}, or ask the agent to.`,
        rest,
      );
    }

    if (blocked) {
      // Commit-first is the way through: then the update can stop on the conflicts and leave them to resolve.
      return result(
        report.updated
          ? 'Updated partly: your uncommitted changes got in the way in one place.'
          : "Can't update yet: your uncommitted changes clash with it.",
        {...rest, blocked: {commit: true, switchTo: null}},
      );
    }

    const message = report.updated ? done : 'Already up to date.';

    return result(
      report.warnings.length && !report.updated
        ? 'Nothing was updated.'
        : message,
      rest,
    );
  }

  /** Removes a worktree and its branch (if merged), then settles its threads. Callers hold the project's lock. */
  async function closeWorktree(
    projectId: string,
    worktreeId: string,
    input: {threads: 'archive' | 'local'; force: boolean},
  ): Promise<{warnings: string[]; conflicts: string[]}> {
    const p = project(projectId);
    const w = worktree(p, worktreeId);
    assertIdle(projectId, [worktreeId]);
    const removed = await wt.removeWorktrees(w.repos, {
      deleteBranch: true,
      force: input.force,
    });

    // Its folders are gone, so its tabs, and the shells working there, go too.
    ctx.places?.closePlace({projectId, worktreeId});
    const threads = threadsIn(projectId, worktreeId);
    const activeThread = store.activeThreadId;

    if (input.threads === 'archive') {
      const now = Date.now();
      for (const t of threads) store.updateThread(t.id, {archivedAt: now});
    }

    store.removeWorktree(projectId, worktreeId);

    if (
      input.threads === 'archive' &&
      threads.some(t => t.id === activeThread)
    ) {
      ctx.activate(projectId, null);
    }

    changed(threads.map(t => t.id));

    return removed;
  }

  /** Merges a worktree's branch into the default branch, then closes the worktree. Callers hold the project's lock. */
  async function land(
    projectId: string,
    worktreeId: string,
    input: {commit: boolean; switchMain: boolean},
  ): Promise<WorktreeResult> {
    const w = worktree(project(projectId), worktreeId);
    assertIdle(projectId, [null, worktreeId]);
    let report: Awaited<ReturnType<typeof wt.mergeWorktrees>>;

    try {
      report = await wt.mergeWorktrees(w.repos, input);
    } catch (err) {
      // Not a failure: the user is asked, and agrees by running it again.
      if (err instanceof wt.MergeBlockedError) {
        return result(err.message, {
          blocked: {commit: err.commit, switchTo: err.switchTo},
        });
      }

      throw err;
    }

    changed(threadsIn(projectId, null).map(t => t.id));

    if (report.conflicts.length) {
      return result(
        'The merge hit conflicts. Resolve them in Local, or ask the agent to.',
        report,
      );
    }

    const target = report.target ?? 'the default branch';
    const message = report.merged
      ? `Merged into ${target}.`
      : `${target} already has everything.`;

    // Everything is in the target now, so the worktree is done: close it, and its threads carry on in Local.
    try {
      const removed = await closeWorktree(projectId, worktreeId, {
        threads: 'local',
        force: false,
      });

      return result(
        `${message} Removed the worktree; its threads moved to Local.`,
        {
          warnings: [...report.warnings, ...removed.warnings],
          conflicts: [],
        },
      );
    } catch (err) {
      const why = err instanceof Error ? err.message : String(err);

      return result(message, {
        ...report,
        warnings: [...report.warnings, `The worktree was left open: ${why}`],
      });
    }
  }

  return {
    async getWorktreeStatus(projectId): Promise<WorktreeStatus> {
      await refreshWorktreeBranches(ctx, projectId);
      const p = project(projectId);
      const roots = await gitRoots(p);
      const repos = await currentRepos(roots);
      const worktrees: WorktreeStatus['worktrees'] = {};
      for (const w of p.worktrees ?? [])
        worktrees[w.id] = await wt.branchStatus(w.repos);
      const current = await wt.branchStatus(repos);

      return {
        git: roots.length > 0,
        branch: roots[0] ? await currentBranch(roots[0]) : null,
        defaultBranch: roots[0] ? await defaultBranch(roots[0]) : null,
        // Mid-rebase a checkout is on no branch, so it isn't in `repos`; its conflicts are counted all the same.
        // Uncommitted changes count while detached too.
        current: {
          ...current,
          dirty: repos.length ? current.dirty : await uncommitted(roots),
          ...(await wt.conflictSummary(roots)),
        },
        worktrees,
      };
    },

    async listLocalBranches(projectId) {
      const p = project(projectId);
      const root = (await gitRoots(p))[0];
      if (!root) return [];
      // git lists the main checkout first; a branch another checkout has can't be checked out in Local too.
      const held = new Map<string, string>();

      for (const c of (await listWorktrees(root)).slice(1)) {
        if (!c.branch) continue;
        const ours = p.worktrees?.find(w =>
          w.repos.some(r => r.path === c.path),
        );

        held.set(c.branch, ours ? nameOf(ours) : basename(c.path));
      }

      const fallback = await defaultBranch(root);
      const names = (await localBranches(root, 60)).filter(b => b !== fallback);
      const all = fallback ? [fallback, ...names] : names;

      return all.slice(0, 30).map(name => ({
        name,
        isDefault: name === fallback,
        heldBy: held.get(name) ?? null,
      }));
    },

    async checkoutLocal(projectId, branch) {
      return exclusive(projectId, async () => {
        const p = project(projectId);
        const roots = await requireRoots(p);
        assertIdle(projectId, [null]);
        if (!(await branchExists(roots[0]!, branch)))
          throw new Error(`There's no branch called ${branch}.`);
        const warnings: string[] = [];
        const switching: string[] = [];

        for (const root of roots) {
          if (await branchExists(root, branch)) switching.push(root);
          else
            warnings.push(
              `${basename(root)} has no ${branch} branch, so it stayed where it was.`,
            );
        }

        try {
          await wt.checkoutLocal(switching, branch);
        } finally {
          // Local's threads stay; their sessions pick up the files as they are now.
          changed(threadsIn(projectId, null).map(t => t.id));
        }

        return result(`Local is on ${branch} now.`, {warnings});
      });
    },

    async renameWorktree(projectId, worktreeId, name) {
      const w = worktree(project(projectId), worktreeId);
      store.renameWorktree(
        projectId,
        worktreeId,
        name === w.repos[0]?.branch ? '' : name,
      );

      ctx.broadcastWorkspace();
    },

    swapWithLocal(projectId, worktreeId) {
      return exclusive(projectId, async () => {
        const p = project(projectId);
        const w = worktree(p, worktreeId);
        assertIdle(projectId, [null, worktreeId]);
        const toLocal = w.repos.map(r => r.branch).join(', ');
        const swapped = await wt.swapWorktrees(w.repos);
        store.updateWorktreeRepos(projectId, worktreeId, swapped.repos);
        // Each branch's threads go with it, so their work stays where they left it.
        const fromLocal = threadsIn(projectId, null).map(t => t.id);
        const fromWorktree = threadsIn(projectId, worktreeId).map(t => t.id);
        store.setThreadsWorktree(fromLocal, worktreeId);
        store.setThreadsWorktree(fromWorktree, null);
        changed([...fromLocal, ...fromWorktree]);
        const toWorktree = swapped.repos.map(r => r.branch).join(', ');

        return result(
          `Local is on ${toLocal} now, and ${nameOf(w)} is on ${toWorktree}. Their threads moved with them.`,
          {warnings: swapped.warnings},
        );
      });
    },

    async openPlace(place) {
      const p = project(place.projectId);
      const w = place.worktreeId ? worktree(p, place.worktreeId) : undefined;
      const dir = sandboxMounts(p.sources, w)[0]?.path;
      if (!dir || !existsSync(dir))
        throw new Error("That folder doesn't exist any more.");
      const error = await requireDesktop(ctx.env).openPath(dir);
      if (error) throw new Error(error);
    },

    createWorktree(projectId, input) {
      return exclusive(projectId, async () => {
        const p = project(projectId);
        const roots = await requireRoots(p);
        const id = randomUUID();
        const branch = input.branch ?? `rokura/${id.slice(0, 8)}`;
        const repos = input.existing
          ? await wt.existingBranchWorktrees(
              roots,
              dirFor(projectId, id),
              input.existing,
            )
          : await wt.createWorktrees(
              roots,
              dirFor(projectId, id),
              branch,
              input.from,
            );

        const on = repos[0]?.branch ?? branch;
        const name = input.name && input.name !== on ? input.name : undefined;
        store.addWorktree(projectId, {
          id,
          ...(name && {name}),
          createdAt: Date.now(),
          repos,
        });

        ctx.activate(projectId, null, id);
        const tracking =
          input.existing && on !== input.existing
            ? `, tracking ${input.existing}`
            : '';

        return result(`Created ${name ?? 'a worktree'} on ${on}${tracking}.`, {
          worktreeId: id,
        });
      });
    },

    async listBranches(projectId, query) {
      const p = project(projectId);
      const root = (await gitRoots(p))[0];
      if (!root) return [];
      const checkouts = await listWorktrees(root);
      // git lists the main checkout first: its branch is Local's, the others are in worktrees.
      const where = new Map(
        checkouts.map((w, i) => [
          w.branch,
          i === 0 ? 'in Local' : 'has a worktree',
        ]),
      );

      const main = await defaultBranch(root);
      const all = await allBranches(root);
      const locals = new Set(
        all.filter(b => b.kind === 'local').map(b => b.name),
      );

      const remotes = await remoteNames(root);
      const q = query.trim().toLowerCase();
      const out: BranchChoice[] = [];
      const counts = {local: 0, remote: 0};

      for (const b of all) {
        if (q && !b.name.toLowerCase().includes(q)) continue;
        if (counts[b.kind] >= 60) continue;
        counts[b.kind]++;
        let taken: string | null = null;

        if (b.kind === 'local') taken = where.get(b.name) ?? null;
        else {
          const local = splitRemoteRef(remotes, b.name)?.branch;
          if (local && locals.has(local)) taken = 'you have it locally';
        }

        out.push({
          ...b,
          taken,
          isDefault: b.kind === 'local' && b.name === main,
        });
      }

      // The default branch leads the local ones, as the usual place to start from.
      return out.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
    },

    syncWorktree(projectId, worktreeId, input) {
      return exclusive(projectId, async () => {
        const w = worktree(project(projectId), worktreeId);
        assertIdle(projectId, [worktreeId]);
        const report = await wt.syncWorktrees(w.repos, input.strategy, {
          commit: input.commit,
        });

        return synced(report, nameOf(w), 'Brought the base branch in.');
      });
    },

    syncCurrent(projectId, input) {
      return exclusive(projectId, async () => {
        const repos = await currentRepos(
          await requireRoots(project(projectId)),
        );

        assertIdle(projectId, [null]);
        const report = await wt.syncWorktrees(repos, input.strategy, {
          commit: input.commit,
        });

        return synced(report, 'Local', 'Brought the default branch in.');
      });
    },

    pullCurrent(projectId) {
      return exclusive(projectId, async () => {
        const roots = await requireRoots(project(projectId));
        assertIdle(projectId, [null]);
        const warnings: string[] = [];
        let pulled = 0;
        let tried = 0;

        try {
          for (const root of roots) {
            const name = basename(root);

            if (!(await currentBranch(root))) {
              if (roots.length > 1)
                warnings.push(
                  `${name} isn't on a branch, so it wasn't pulled.`,
                );
              continue;
            }

            if (!(await hasUpstream(root))) {
              warnings.push(
                `${name}'s branch doesn't track a remote branch, so there's nothing to pull.`,
              );

              continue;
            }

            tried++;
            const before = (await git(root, ['rev-parse', 'HEAD'])).trim();

            try {
              // Fast-forward only: a pull never makes a merge commit or leaves conflicts behind.
              await git(root, ['pull', '--ff-only']);
            } catch (err) {
              warnings.push(
                `${name}: ${err instanceof Error ? err.message : String(err)}`,
              );

              continue;
            }

            if ((await git(root, ['rev-parse', 'HEAD'])).trim() !== before)
              pulled++;
          }
        } finally {
          changed(threadsIn(projectId, null).map(t => t.id));
        }

        if (tried === 0) throw new Error(warnings[0] ?? 'Nothing to pull.');
        const message = pulled
          ? 'Pulled the latest changes.'
          : warnings.length
            ? 'Nothing was pulled.'
            : 'Already up to date.';

        return result(message, {warnings});
      });
    },

    mergeWorktree(projectId, worktreeId, input) {
      return exclusive(projectId, () => land(projectId, worktreeId, input));
    },

    mergeCurrent(projectId, input) {
      return exclusive(projectId, async () => {
        const roots = await requireRoots(project(projectId));
        assertIdle(projectId, [null]);
        let report: Awaited<ReturnType<typeof wt.mergeCurrent>>;

        try {
          report = await wt.mergeCurrent(roots, input);
        } catch (err) {
          if (err instanceof wt.MergeBlockedError) {
            return result(err.message, {
              blocked: {commit: err.commit, switchTo: err.switchTo},
            });
          }

          throw err;
        }

        changed(threadsIn(projectId, null).map(t => t.id));

        if (report.conflicts.length) {
          return result(
            'The merge hit conflicts. Resolve them in Local, or ask the agent to.',
            report,
          );
        }

        const target = report.target ?? 'the default branch';
        const message = report.merged
          ? `Merged ${report.branch} into ${target}. Local is on ${target} now.`
          : `${target} already has everything.`;

        return result(message, report);
      });
    },

    async getConflicts(place) {
      return conflicts.conflictState(await checkoutsOf(place));
    },

    resolveConflict(place, input) {
      return onConflicts(place, checkouts =>
        conflicts.resolveConflict(checkouts, input),
      );
    },

    finishConflicts(place) {
      return onConflicts(place, conflicts.finishConflicts);
    },

    abortConflicts(place) {
      return onConflicts(place, conflicts.abortConflicts);
    },

    removeWorktree(projectId, worktreeId, input) {
      return exclusive(projectId, async () => {
        const removed = await closeWorktree(projectId, worktreeId, input);

        return result(
          input.threads === 'local'
            ? 'Removed the worktree; its threads moved to Local.'
            : 'Removed the worktree.',
          removed,
        );
      });
    },
  };
}

/** Uncommitted files across the repositories, for a checkout that isn't on a branch (`branchStatus` skips those). */
async function uncommitted(roots: string[]): Promise<number> {
  let n = 0;
  for (const root of roots)
    n += (await changedFiles(root).catch(() => [])).length;

  return n;
}
