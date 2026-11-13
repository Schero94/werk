import {randomUUID} from 'node:crypto';
import {existsSync} from 'node:fs';
import {basename, join, posix} from 'node:path';

import type {
  BranchChoice,
  BranchStatus,
  Placement,
  WorktreeRepo,
  WorktreeResult,
  WorktreeStatus,
} from '@n8n-loop/protocol/host-api/types';

import type {AppContext} from '../app-context';
import {gitRoots, moving, refreshWorktreeBranches} from '../branch-sync';
import * as conflicts from '../conflicts';
import type {Handlers} from '../dispatcher';
import {requireDesktop} from '../env';
import {type Git, localRepos, splitRemoteRef} from '../git';
import {sandboxMounts, type StoredWorktree} from '../sources';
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

/** The machine a place's checkouts are on: git there, its main checkouts, and where its worktrees go. */
interface PlaceMachine {
  placement: Placement;
  g: Git;
  /** The repositories' main checkouts: Local's, or Cloud's on the project's machine. */
  roots: () => Promise<string[]>;
  dirFor: (worktreeId: string) => string;
  /** What the main checkout is called: Local or Cloud. */
  label: string;
}

const EMPTY: BranchStatus = {
  dirty: 0,
  ahead: 0,
  behind: 0,
  missing: false,
  conflicts: 0,
  unfinished: false,
};

/**
 * A project's threads work in places: a main checkout (Local on this computer, Cloud on the project's cloud machine,
 * `worktreeId` null) or one of its worktrees, each of which is on one of those two machines. Cloud mirrors Local: the
 * same calls with `cloud` placement run the same git on the machine. A thread stays in its place whatever branch the
 * place has checked out; only removing a worktree, or the swap that repairs an old layout, moves threads.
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

  const placementOf = (w: StoredWorktree): Placement => w.placement ?? 'local';

  const nameOf = (w: {name?: string; repos: WorktreeRepo[]}) =>
    w.name ?? w.repos[0]?.branch ?? 'the worktree';

  /** The machine for a placement in a project. Cloud's needs the project's Cloud set up. */
  function machineFor(
    projectId: string,
    placement: Placement = 'local',
  ): PlaceMachine {
    if (placement === 'local') {
      const p = project(projectId);

      return {
        placement,
        g: localRepos,
        roots: () => gitRoots(p),
        dirFor: id => join(ctx.env.dataDir, 'worktrees', projectId, id),
        label: 'Local',
      };
    }

    if (!project(projectId).cloud)
      throw new Error("This project's Cloud isn't set up yet.");
    const c = ctx.cloud.git(projectId);

    return {
      placement,
      g: c.g,
      roots: async () => c.roots,
      dirFor: id => posix.join(c.worktreesDir, id),
      label: 'Cloud',
    };
  }

  async function requireRoots(m: PlaceMachine): Promise<string[]> {
    const roots = await m.roots();
    if (roots.length === 0)
      throw new Error("None of this project's folders is a git repository.");

    return roots;
  }

  /** The project's threads working in a worktree, or in a main checkout (Local or Cloud) with null. */
  function threadsIn(
    projectId: string,
    worktreeId: string | null,
    placement: Placement = 'local',
  ) {
    return store.threads.filter(
      t =>
        t.projectId === projectId &&
        (t.worktreeId ?? null) === worktreeId &&
        (worktreeId !== null || (t.placement ?? 'local') === placement),
    );
  }

  /** Files change under a thread that is mid-turn, so nothing moves while one runs. */
  function assertIdle(
    projectId: string,
    worktreeIds: (string | null)[],
    placement: Placement = 'local',
  ): void {
    for (const id of worktreeIds) {
      const running = threadsIn(projectId, id, placement).find(
        t => ctx.threads.status(t.id) !== 'idle',
      );

      if (running)
        throw new Error(
          `"${running.title}" is still working. Wait for it to finish or stop it first.`,
        );
    }
  }

  /** One git change at a time per machine of a project: Local's and Cloud's run independently. */
  async function exclusive<T>(
    projectId: string,
    placement: Placement,
    fn: () => Promise<T>,
  ): Promise<T> {
    const key = placement === 'local' ? projectId : `${projectId}:cloud`;
    if (moving.has(key))
      throw new Error(
        'Another worktree operation on this project is still running.',
      );
    moving.add(key);

    try {
      return await fn();
    } finally {
      moving.delete(key);
    }
  }

  /** The placement of a place: its worktree's, or the given one for a main checkout. */
  function placeOf(place: {
    projectId: string;
    worktreeId: string | null;
    placement?: Placement;
  }): Placement {
    return place.worktreeId
      ? placementOf(worktree(project(place.projectId), place.worktreeId))
      : (place.placement ?? 'local');
  }

  /** The git checkouts a place works in: the machine's main checkouts, or the worktree's copies of them. */
  async function checkoutsOf(
    place: {projectId: string; worktreeId: string | null},
    m: PlaceMachine,
  ): Promise<string[]> {
    const p = project(place.projectId);

    return place.worktreeId
      ? worktree(p, place.worktreeId).repos.map(r => r.path)
      : m.roots();
  }

  /** Runs a change to a place's conflicts, then says where they stand and refreshes what shows git state. */
  function onConflicts(
    place: {
      projectId: string;
      worktreeId: string | null;
      placement?: Placement;
    },
    fn: (checkouts: string[], g: Git) => Promise<void>,
  ) {
    const placement = placeOf(place);

    return exclusive(place.projectId, placement, async () => {
      assertIdle(place.projectId, [place.worktreeId], placement);
      const m = machineFor(place.projectId, placement);
      const checkouts = await checkoutsOf(place, m);

      try {
        await fn(checkouts, m.g);
      } finally {
        changed(
          threadsIn(place.projectId, place.worktreeId, placement).map(
            t => t.id,
          ),
        );
      }

      return conflicts.conflictState(checkouts, m.g);
    });
  }

  /** Sessions rebuild so their sandbox points at the right folders; the sidebar and open thread follow. */
  function changed(threadIds: readonly string[]): void {
    for (const id of threadIds) ctx.threads.invalidate(id);
    ctx.broadcastWorkspace();
    ctx.broadcastSession();
  }

  /** A main checkout's repos on their current branch, based on the default branch unless they are on it. */
  async function currentRepos(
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

  /** Removes a worktree and its branch (if merged), then settles its threads. Callers hold the machine's lock. */
  async function closeWorktree(
    projectId: string,
    worktreeId: string,
    input: {threads: 'archive' | 'local'; force: boolean},
  ): Promise<{warnings: string[]; conflicts: string[]}> {
    const p = project(projectId);
    const w = worktree(p, worktreeId);
    const m = machineFor(projectId, placementOf(w));
    assertIdle(projectId, [worktreeId]);
    const removed = await wt.removeWorktrees(
      w.repos,
      {deleteBranch: true, force: input.force},
      m.g,
    );

    // Its folders are gone, so its tabs, and the shells working there, go too.
    if (m.placement === 'local')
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
      ctx.activate(projectId, null, null, m.placement);
    }

    changed(threads.map(t => t.id));

    return removed;
  }

  /** Merges a worktree's branch into the default branch, then closes the worktree. Callers hold the machine's lock. */
  async function land(
    projectId: string,
    worktreeId: string,
    input: {commit: boolean; switchMain: boolean},
  ): Promise<WorktreeResult> {
    const w = worktree(project(projectId), worktreeId);
    const m = machineFor(projectId, placementOf(w));
    assertIdle(projectId, [null, worktreeId], m.placement);
    let report: Awaited<ReturnType<typeof wt.mergeWorktrees>>;

    try {
      report = await wt.mergeWorktrees(w.repos, input, m.g);
    } catch (err) {
      // Not a failure: the user is asked, and agrees by running it again.
      if (err instanceof wt.MergeBlockedError) {
        return result(err.message, {
          blocked: {commit: err.commit, switchTo: err.switchTo},
        });
      }

      throw err;
    }

    changed(threadsIn(projectId, null, m.placement).map(t => t.id));

    if (report.conflicts.length) {
      return result(
        `The merge hit conflicts. Resolve them in ${m.label}, or ask the agent to.`,
        report,
      );
    }

    const target = report.target ?? 'the default branch';
    const message = report.merged
      ? `Merged into ${target}.`
      : `${target} already has everything.`;

    // Everything is in the target now, so the worktree is done: close it, and its threads carry on in the main checkout.
    try {
      const removed = await closeWorktree(projectId, worktreeId, {
        threads: 'local',
        force: false,
      });

      return result(
        `${message} Removed the worktree; its threads moved to ${m.label}.`,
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
    async getWorktreeStatus(projectId, placement = 'local') {
      const p = project(projectId);

      if (placement === 'cloud') {
        // Nothing to read until the machine exists; reading it would start one.
        const own = (p.worktrees ?? []).filter(w => w.placement === 'cloud');
        if (!p.cloud?.boxId)
          return {
            git: (await gitRoots(p)).length > 0,
            branch: null,
            defaultBranch: null,
            current: EMPTY,
            worktrees: Object.fromEntries(own.map(w => [w.id, EMPTY])),
          };
      } else await refreshWorktreeBranches(ctx, projectId);

      const m = machineFor(projectId, placement);
      const roots = await m.roots();
      const repos = await currentRepos(roots, m.g);
      const worktrees: WorktreeStatus['worktrees'] = {};

      for (const w of p.worktrees ?? []) {
        if (placementOf(w) !== placement) continue;
        worktrees[w.id] = await wt.branchStatus(w.repos, m.g);
      }

      const current = await wt.branchStatus(repos, m.g);
      // Every repository gets a line, detached ones too (branchStatus only sees those on a branch).
      const each =
        roots.length > 1
          ? await Promise.all(
              roots.map(
                async root =>
                  current.repos?.find(r => r.name === basename(root)) ?? {
                    name: basename(root),
                    branch: null,
                    baseBranch: null,
                    dirty: await uncommitted([root], m.g),
                    ahead: 0,
                  },
              ),
            )
          : undefined;

      return {
        git: roots.length > 0,
        branch: roots[0] ? await m.g.currentBranch(roots[0]) : null,
        defaultBranch: roots[0] ? await m.g.defaultBranch(roots[0]) : null,
        // Mid-rebase a checkout is on no branch, so it isn't in `repos`; its conflicts are counted all the same.
        // Uncommitted changes count while detached too.
        current: {
          ...current,
          dirty: repos.length ? current.dirty : await uncommitted(roots, m.g),
          ...(await wt.conflictSummary(roots, m.g)),
          repos: each,
        },
        worktrees,
      };
    },

    async listLocalBranches(projectId, placement = 'local', repo) {
      const p = project(projectId);
      const m = machineFor(projectId, placement);
      const roots = await m.roots();
      const root = repo ? roots.find(r => basename(r) === repo) : roots[0];
      if (!root) return [];
      // git lists the main checkout first; a branch another checkout has can't be checked out in the main one too.
      const held = new Map<string, string>();

      for (const c of (await m.g.listWorktrees(root)).slice(1)) {
        if (!c.branch) continue;
        const ours = p.worktrees?.find(w =>
          w.repos.some(r => r.path === c.path),
        );

        held.set(c.branch, ours ? nameOf(ours) : basename(c.path));
      }

      const fallback = await m.g.defaultBranch(root);
      const names = (await m.g.localBranches(root, 500)).filter(
        b => b !== fallback,
      );

      const all = fallback ? [fallback, ...names] : names;

      return all.map(name => ({
        name,
        isDefault: name === fallback,
        heldBy: held.get(name) ?? null,
      }));
    },

    async checkoutLocal(projectId, branch, placement = 'local', repo, create) {
      return exclusive(projectId, placement, async () => {
        const m = machineFor(projectId, placement);
        const all = await requireRoots(m);
        const roots = repo ? all.filter(r => basename(r) === repo) : all;
        if (!roots.length)
          throw new Error(`This project has no repository called ${repo}.`);
        assertIdle(projectId, [null], placement);
        const warnings: string[] = [];
        const switching: string[] = [];

        if (create) {
          for (const root of roots)
            if (
              (await m.g.branchExists(root, branch)) ||
              (await m.g.remoteBranchExists(root, `origin/${branch}`))
            )
              throw new Error(`There's already a branch called ${branch}.`);

          try {
            await wt.checkoutLocal(roots, branch, m.g, true);
          } finally {
            changed(threadsIn(projectId, null, placement).map(t => t.id));
          }

          return result(
            repo
              ? `${repo} is on the new branch ${branch}.`
              : `${m.label} is on the new branch ${branch}.`,
            {warnings},
          );
        }

        for (const root of roots) {
          // On the machine a branch may only be on origin yet: `checkout` makes the tracking branch from it.
          if (
            (await m.g.branchExists(root, branch)) ||
            (await m.g.remoteBranchExists(root, `origin/${branch}`))
          )
            switching.push(root);
          else
            warnings.push(
              `${basename(root)} has no ${branch} branch, so it stayed where it was.`,
            );
        }

        // Any repository having it is enough; the others stay where they are.
        if (!switching.length)
          throw new Error(`There's no branch called ${branch}.`);

        try {
          await wt.checkoutLocal(switching, branch, m.g);
        } finally {
          // The main checkout's threads stay; their sessions pick up the files as they are now.
          changed(threadsIn(projectId, null, placement).map(t => t.id));
        }

        return result(
          repo
            ? `${repo} is on ${branch} now.`
            : `${m.label} is on ${branch} now.`,
          {warnings},
        );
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
      const w = worktree(project(projectId), worktreeId);
      const placement = placementOf(w);

      return exclusive(projectId, placement, async () => {
        const m = machineFor(projectId, placement);
        assertIdle(projectId, [null, worktreeId], placement);
        const toMain = w.repos.map(r => r.branch).join(', ');
        const swapped = await wt.swapWorktrees(w.repos, m.g);
        store.updateWorktreeRepos(projectId, worktreeId, swapped.repos);
        // Each branch's threads go with it, so their work stays where they left it.
        const fromMain = threadsIn(projectId, null, placement).map(t => t.id);
        const fromWorktree = threadsIn(projectId, worktreeId).map(t => t.id);
        store.setThreadsWorktree(fromMain, worktreeId);
        store.setThreadsWorktree(fromWorktree, null);
        changed([...fromMain, ...fromWorktree]);
        const toWorktree = swapped.repos.map(r => r.branch).join(', ');

        return result(
          `${m.label} is on ${toMain} now, and ${nameOf(w)} is on ${toWorktree}. Their threads moved with them.`,
          {warnings: swapped.warnings},
        );
      });
    },

    async openPlace(place) {
      const p = project(place.projectId);
      const w = place.worktreeId ? worktree(p, place.worktreeId) : undefined;
      if (placeOf(place) === 'cloud')
        throw new Error("A cloud place's folders are on its machine.");
      const dir = sandboxMounts(p.sources, w)[0]?.path;
      if (!dir || !existsSync(dir))
        throw new Error("That folder doesn't exist any more.");
      const error = await requireDesktop(ctx.env).openPath(dir);
      if (error) throw new Error(error);
    },

    createWorktree(projectId, input) {
      const placement = input.placement ?? 'local';

      return exclusive(projectId, placement, async () => {
        const m = machineFor(projectId, placement);
        const roots = await requireRoots(m);
        const id = randomUUID();
        const branch = input.branch ?? `rokura/${id.slice(0, 8)}`;
        const repos = input.existing
          ? await wt.existingBranchWorktrees(
              roots,
              m.dirFor(id),
              input.existing,
              m.g,
            )
          : await wt.createWorktrees(
              roots,
              m.dirFor(id),
              branch,
              input.from,
              m.g,
            );

        const on = repos[0]?.branch ?? branch;
        const name = input.name && input.name !== on ? input.name : undefined;
        store.addWorktree(projectId, {
          id,
          ...(name && {name}),
          createdAt: Date.now(),
          repos,
          ...(placement === 'cloud' && {placement: 'cloud' as const}),
        });

        ctx.activate(projectId, null, id, placement);
        const tracking =
          input.existing && on !== input.existing
            ? `, tracking ${input.existing}`
            : '';

        return result(`Created ${name ?? 'a worktree'} on ${on}${tracking}.`, {
          worktreeId: id,
        });
      });
    },

    async listBranches(projectId, query, placement = 'local') {
      const m = machineFor(projectId, placement);
      const root = (await m.roots())[0];
      if (!root) return [];
      const checkouts = await m.g.listWorktrees(root);
      // git lists the main checkout first: its branch is the main checkout's, the others are in worktrees.
      const where = new Map(
        checkouts.map((w, i) => [
          w.branch,
          i === 0 ? `in ${m.label}` : 'has a worktree',
        ]),
      );

      const main = await m.g.defaultBranch(root);
      const all = await m.g.allBranches(root);
      const locals = new Set(
        all.filter(b => b.kind === 'local').map(b => b.name),
      );

      const remotes = await m.g.remoteNames(root);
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
          if (local && locals.has(local))
            taken =
              placement === 'cloud'
                ? 'the machine has it'
                : 'you have it locally';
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
      const w = worktree(project(projectId), worktreeId);
      const placement = placementOf(w);

      return exclusive(projectId, placement, async () => {
        const m = machineFor(projectId, placement);
        assertIdle(projectId, [worktreeId]);
        const report = await wt.syncWorktrees(
          w.repos,
          input.strategy,
          {commit: input.commit},
          m.g,
        );

        return synced(report, nameOf(w), 'Brought the base branch in.');
      });
    },

    syncCurrent(projectId, input, placement = 'local') {
      return exclusive(projectId, placement, async () => {
        const m = machineFor(projectId, placement);
        const repos = await currentRepos(await requireRoots(m), m.g);
        assertIdle(projectId, [null], placement);
        const report = await wt.syncWorktrees(
          repos,
          input.strategy,
          {commit: input.commit},
          m.g,
        );

        return synced(report, m.label, 'Brought the default branch in.');
      });
    },

    pullCurrent(projectId, placement = 'local') {
      return exclusive(projectId, placement, async () => {
        const m = machineFor(projectId, placement);
        const roots = await requireRoots(m);
        assertIdle(projectId, [null], placement);
        const warnings: string[] = [];
        let pulled = 0;
        let tried = 0;

        try {
          for (const root of roots) {
            const name = basename(root);

            if (!(await m.g.currentBranch(root))) {
              if (roots.length > 1)
                warnings.push(
                  `${name} isn't on a branch, so it wasn't pulled.`,
                );
              continue;
            }

            if (!(await m.g.hasUpstream(root))) {
              warnings.push(
                `${name}'s branch doesn't track a remote branch, so there's nothing to pull.`,
              );

              continue;
            }

            tried++;
            const before = await m.g.headCommit(root);

            try {
              // Fast-forward only: a pull never makes a merge commit or leaves conflicts behind.
              await m.g.git(root, ['pull', '--ff-only']);
            } catch (err) {
              warnings.push(
                `${name}: ${err instanceof Error ? err.message : String(err)}`,
              );

              continue;
            }

            if ((await m.g.headCommit(root)) !== before) pulled++;
          }
        } finally {
          changed(threadsIn(projectId, null, placement).map(t => t.id));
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
      const placement = placementOf(worktree(project(projectId), worktreeId));

      return exclusive(projectId, placement, () =>
        land(projectId, worktreeId, input),
      );
    },

    mergeCurrent(projectId, input, placement = 'local') {
      return exclusive(projectId, placement, async () => {
        const m = machineFor(projectId, placement);
        const roots = await requireRoots(m);
        assertIdle(projectId, [null], placement);
        let report: Awaited<ReturnType<typeof wt.mergeCurrent>>;

        try {
          report = await wt.mergeCurrent(roots, input, m.g);
        } catch (err) {
          if (err instanceof wt.MergeBlockedError) {
            return result(err.message, {
              blocked: {commit: err.commit, switchTo: err.switchTo},
            });
          }

          throw err;
        }

        changed(threadsIn(projectId, null, placement).map(t => t.id));

        if (report.conflicts.length) {
          return result(
            `The merge hit conflicts. Resolve them in ${m.label}, or ask the agent to.`,
            report,
          );
        }

        const target = report.target ?? 'the default branch';
        const message = report.merged
          ? `Merged ${report.branch} into ${target}. ${m.label} is on ${target} now.`
          : `${target} already has everything.`;

        return result(message, report);
      });
    },

    async getConflicts(place) {
      const m = machineFor(place.projectId, placeOf(place));

      return conflicts.conflictState(await checkoutsOf(place, m), m.g);
    },

    resolveConflict(place, input) {
      return onConflicts(place, (checkouts, g) =>
        conflicts.resolveConflict(checkouts, input, g),
      );
    },

    finishConflicts(place) {
      return onConflicts(place, conflicts.finishConflicts);
    },

    abortConflicts(place) {
      return onConflicts(place, conflicts.abortConflicts);
    },

    removeWorktree(projectId, worktreeId, input) {
      const w = worktree(project(projectId), worktreeId);
      const placement = placementOf(w);

      return exclusive(projectId, placement, async () => {
        const removed = await closeWorktree(projectId, worktreeId, input);
        const main = placement === 'cloud' ? 'Cloud' : 'Local';

        return result(
          input.threads === 'local'
            ? `Removed the worktree; its threads moved to ${main}.`
            : input.threads === 'archive'
              ? 'Removed the worktree and archived its threads.'
              : 'Removed the worktree.',
          removed,
        );
      });
    },
  };
}

/** Uncommitted files across the repositories, for a checkout that isn't on a branch (`branchStatus` skips those). */
async function uncommitted(roots: string[], g: Git): Promise<number> {
  let n = 0;
  for (const root of roots)
    n += (await g.changedFiles(root).catch(() => [])).length;

  return n;
}
