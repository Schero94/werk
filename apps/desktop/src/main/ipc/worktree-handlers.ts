import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { app } from "electron";
import type { WorktreeRepo, WorktreeResult, WorktreeStatus } from "../../shared/types";
import type { AppContext } from "../app-context";
import { gitRoots, moving, reconcile, rehomeThreads } from "../branch-sync";
import * as conflicts from "../conflicts";
import { changedFiles, currentBranch, defaultBranch } from "../git";
import type { StoredProject } from "../stores/workspace-store";
import * as wt from "../worktrees";
import type { Handlers } from "./register";

type WorktreeHandlers = Pick<
  Handlers,
  | "getWorktreeStatus"
  | "createWorktree"
  | "swapWorktree"
  | "syncWorktree"
  | "syncCurrent"
  | "mergeWorktree"
  | "mergeCurrent"
  | "removeWorktree"
  | "getConflicts"
  | "resolveConflict"
  | "finishConflicts"
  | "abortConflicts"
>;

export function worktreeHandlers(ctx: AppContext): WorktreeHandlers {
  const { store } = ctx;

  function project(id: string): StoredProject {
    const p = store.project(id);
    if (!p) throw new Error("Project not found.");
    return p;
  }

  function worktree(p: StoredProject, id: string) {
    const w = p.worktrees?.find((x) => x.id === id);
    if (!w) throw new Error("Worktree not found.");
    return w;
  }

  async function requireRoots(p: StoredProject): Promise<string[]> {
    const roots = await gitRoots(p);
    if (roots.length === 0) throw new Error("None of this project's folders is a git repository.");
    return roots;
  }

  /** The project's threads working in a worktree, or on the current branch with null. */
  function threadsIn(projectId: string, worktreeId: string | null) {
    return store.threads.filter((t) => t.projectId === projectId && (t.worktreeId ?? null) === worktreeId);
  }

  /** Files change under a thread that is mid-turn, so nothing moves while one runs. */
  function assertIdle(projectId: string, worktreeIds: (string | null)[]): void {
    for (const id of worktreeIds) {
      const running = threadsIn(projectId, id).find((t) => ctx.threads.status(t.id) !== "idle");
      if (running) throw new Error(`"${running.title}" is still working. Wait for it to finish or stop it first.`);
    }
  }

  async function exclusive<T>(projectId: string, fn: () => Promise<T>): Promise<T> {
    if (moving.has(projectId)) throw new Error("Another worktree operation on this project is still running.");
    moving.add(projectId);
    try {
      return await fn();
    } finally {
      moving.delete(projectId);
    }
  }

  /** The git checkouts a place works in: the project's repositories, or the worktree's copies of them. */
  async function checkoutsOf(place: { projectId: string; worktreeId: string | null }): Promise<string[]> {
    const p = project(place.projectId);
    return place.worktreeId ? worktree(p, place.worktreeId).repos.map((r) => r.path) : gitRoots(p);
  }

  /** Runs a change to a place's conflicts, then says where they stand and refreshes what shows git state. */
  function onConflicts(
    place: { projectId: string; worktreeId: string | null },
    fn: (checkouts: string[]) => Promise<void>,
  ) {
    return exclusive(place.projectId, async () => {
      assertIdle(place.projectId, [place.worktreeId]);
      const checkouts = await checkoutsOf(place);
      try {
        await fn(checkouts);
      } finally {
        changed(threadsIn(place.projectId, place.worktreeId).map((t) => t.id));
      }
      return conflicts.conflictState(checkouts);
    });
  }

  const dirFor = (projectId: string, worktreeId: string) =>
    join(app.getPath("userData"), "worktrees", projectId, worktreeId);

  /** Sessions rebuild so their sandbox points at the new folders; the sidebar and open thread follow. */
  function changed(threadIds: readonly string[]): void {
    for (const id of threadIds) ctx.threads.invalidate(id);
    ctx.broadcastWorkspace();
    ctx.broadcastSession();
  }

  /** The main checkouts as repos on their current branch, based on the default branch unless they are on it. */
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
        returnBranch: null,
      });
    }
    return repos;
  }

  const result = (
    message: string,
    parts: Partial<WorktreeResult> & { warnings?: string[]; conflicts?: string[] } = {},
  ): WorktreeResult => ({
    message,
    warnings: [],
    conflicts: [],
    worktreeId: null,
    undo: null,
    blocked: null,
    ...parts,
  });

  /** What an update from the base branch says, in the worktree or main checkout named by `where`. */
  function synced(report: Awaited<ReturnType<typeof wt.syncWorktrees>>, where: string, done: string): WorktreeResult {
    const { blocked, ...rest } = report;
    if (report.conflicts.length) {
      return result(`The update hit conflicts. Resolve them in ${where}, or ask the agent to.`, rest);
    }
    if (blocked) {
      // Commit-first is the way through: then the update can stop on the conflicts and leave them to resolve.
      return result(
        report.updated
          ? "Updated partly: your uncommitted changes got in the way in one place."
          : "Can't update yet: your uncommitted changes clash with it.",
        { ...rest, blocked: { commit: true, switchTo: null } },
      );
    }
    const message = report.updated ? done : "Already up to date.";
    return result(report.warnings.length && !report.updated ? "Nothing was updated." : message, rest);
  }

  /** Removes a worktree and its branch (if merged), then settles its threads. Callers hold the project's lock. */
  async function closeWorktree(
    projectId: string,
    worktreeId: string,
    input: { threads: string; force: boolean },
  ): Promise<{ warnings: string[]; conflicts: string[] }> {
    const p = project(projectId);
    const w = worktree(p, worktreeId);
    assertIdle(projectId, [worktreeId]);
    const removed = await wt.removeWorktrees(w.repos, { deleteBranch: true, force: input.force });
    // Its folders are gone, so its tabs, and the shells working there, go too.
    ctx.tabs.closePlace({ projectId, worktreeId });
    const threads = threadsIn(projectId, worktreeId);
    const activeThread = store.activeThreadId;
    if (input.threads === "archive") {
      const now = Date.now();
      for (const t of threads) store.updateThread(t.id, { archivedAt: now });
    }
    store.removeWorktree(projectId, worktreeId);
    if (input.threads === "archive" && threads.some((t) => t.id === activeThread)) {
      ctx.activate(projectId, null);
    }
    changed(threads.map((t) => t.id));
    return removed;
  }

  /** Trades the current branch and a worktree's branch, and moves threads after them. Callers hold the project's lock. */
  async function swap(projectId: string, worktreeId: string): Promise<WorktreeResult> {
    const p = project(projectId);
    const w = worktree(p, worktreeId);
    assertIdle(projectId, [null, worktreeId]);
    // The stored worktree is updated in place below, so note its branches before that.
    const nowInMain = w.repos.map((r) => r.branch).join(", ");
    const swapped = await wt.swapWorktrees(w.repos);
    store.updateWorktreeRepos(projectId, worktreeId, swapped.repos);
    // Threads belong to their branch, so each one goes to wherever its branch is checked out now.
    const main = w.repos[0] ? await currentBranch(w.repos[0].repoRoot) : null;
    const moved = rehomeThreads(ctx, projectId, main);
    changed(moved);
    const nowInWorktree = swapped.repos.map((r) => r.branch).join(", ");
    return result(`${nowInMain} is now the current branch. ${nowInWorktree} moved to the worktree.`, {
      warnings: swapped.warnings,
      worktreeId,
      undo: { kind: "swap", worktreeId },
    });
  }

  /** Merges a worktree's branch into the default branch, then closes the worktree. Callers hold the project's lock. */
  async function land(
    projectId: string,
    worktreeId: string,
    input: { commit: boolean; switchMain: boolean },
  ): Promise<WorktreeResult> {
    const w = worktree(project(projectId), worktreeId);
    assertIdle(projectId, [null, worktreeId]);
    let report: Awaited<ReturnType<typeof wt.mergeWorktrees>>;
    try {
      report = await wt.mergeWorktrees(w.repos, input);
    } catch (err) {
      // Not a failure: the user is asked, and agrees by running it again.
      if (err instanceof wt.MergeBlockedError) {
        return result(err.message, { blocked: { commit: err.commit, switchTo: err.switchTo } });
      }
      throw err;
    }
    changed(threadsIn(projectId, null).map((t) => t.id));
    if (report.conflicts.length) {
      return result("The merge hit conflicts. Resolve them in the main checkout, or ask the agent to.", report);
    }
    const target = report.target ?? "the default branch";
    const message = report.merged ? `Merged into ${target}.` : `${target} already has everything.`;
    // Everything is in the target now, so the worktree is done: close it, and its threads carry on in the current branch.
    try {
      const removed = await closeWorktree(projectId, worktreeId, { threads: "current", force: false });
      return result(`${message} Closed the worktree.`, {
        warnings: [...report.warnings, ...removed.warnings],
        conflicts: [],
      });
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
      await reconcile(ctx, projectId);
      const p = project(projectId);
      const roots = await gitRoots(p);
      const repos = await currentRepos(roots);
      const worktrees: WorktreeStatus["worktrees"] = {};
      for (const w of p.worktrees ?? []) worktrees[w.id] = await wt.branchStatus(w.repos);
      return {
        git: roots.length > 0,
        branch: roots[0] ? await currentBranch(roots[0]) : null,
        defaultBranch: roots[0] ? await defaultBranch(roots[0]) : null,
        // Mid-rebase a checkout is on no branch, so it isn't in `repos`; its conflicts are counted all the same.
        current: { ...(await wt.branchStatus(repos)), ...(await wt.conflictSummary(roots)) },
        worktrees,
      };
    },

    createWorktree(projectId, input) {
      return exclusive(projectId, async () => {
        const p = project(projectId);
        const roots = await requireRoots(p);
        const id = randomUUID();
        const branch = input.branch ?? `rokura/${id.slice(0, 8)}`;
        const repos = await wt.createWorktrees(roots, dirFor(projectId, id), branch, input.from);
        store.addWorktree(projectId, { id, origin: "created", createdAt: Date.now(), repos });
        ctx.activate(projectId, null, id);
        return result(`Created a worktree on ${branch}.`, { worktreeId: id });
      });
    },

    async swapWorktree(projectId, worktreeId) {
      // Pin each thread to its branch, and settle anything changed outside the app, before the branches move.
      await reconcile(ctx, projectId);
      return exclusive(projectId, () => swap(projectId, worktreeId));
    },

    syncWorktree(projectId, worktreeId, input) {
      return exclusive(projectId, async () => {
        const w = worktree(project(projectId), worktreeId);
        assertIdle(projectId, [worktreeId]);
        const report = await wt.syncWorktrees(w.repos, input.strategy, { commit: input.commit });
        return synced(report, "the worktree", "Brought the base branch in.");
      });
    },

    syncCurrent(projectId, input) {
      return exclusive(projectId, async () => {
        const repos = await currentRepos(await requireRoots(project(projectId)));
        assertIdle(projectId, [null]);
        const report = await wt.syncWorktrees(repos, input.strategy, { commit: input.commit });
        return synced(report, "the main checkout", "Brought the default branch in.");
      });
    },

    mergeWorktree(projectId, worktreeId, input) {
      return exclusive(projectId, () => land(projectId, worktreeId, input));
    },

    async mergeCurrent(projectId, input) {
      await reconcile(ctx, projectId);
      return exclusive(projectId, async () => {
        const p = project(projectId);
        const roots = await requireRoots(p);
        assertIdle(projectId, [null]);

        // When one of the project's worktrees holds the default branch (e.g. after "Set to current branch"), git can't
        // check it out in the main checkout too. Swap them back, so the current branch becomes that worktree, and land it.
        const targets = await Promise.all(roots.map((root) => defaultBranch(root)));
        const home = (p.worktrees ?? []).find(
          (w) =>
            w.repos.length === roots.length &&
            roots.every((root, i) => w.repos.some((r) => r.repoRoot === root && r.branch === targets[i])),
        );
        if (home) {
          assertIdle(projectId, [home.id]);
          // Check what would stop the merge before swapping, so a blocked merge leaves everything where it was.
          const dirty = await Promise.all(roots.map(async (root) => (await changedFiles(root)).length > 0));
          if (dirty.some(Boolean) && !input.commit) {
            const branches = (await Promise.all(roots.map((root) => currentBranch(root)))).filter(Boolean).join(", ");
            return result(`Can't merge yet: ${branches} has uncommitted changes that wouldn't be merged.`, {
              blocked: { commit: true, switchTo: null },
            });
          }
          for (const r of home.repos) {
            if ((await changedFiles(r.path)).length > 0) {
              throw new Error(
                `${r.branch} has uncommitted changes in its worktree. Commit or discard them there before merging into it.`,
              );
            }
          }
          const swapped = await swap(projectId, home.id);
          const landed = await land(projectId, home.id, { commit: input.commit, switchMain: false });
          return { ...landed, warnings: [...swapped.warnings, ...landed.warnings] };
        }

        let report: Awaited<ReturnType<typeof wt.mergeCurrent>>;
        try {
          report = await wt.mergeCurrent(roots, input);
        } catch (err) {
          if (err instanceof wt.MergeBlockedError) {
            return result(err.message, { blocked: { commit: err.commit, switchTo: err.switchTo } });
          }
          throw err;
        }
        // The main checkout is on the default branch now; threads follow their branches.
        const main = roots[0] ? await currentBranch(roots[0]) : null;
        changed([...threadsIn(projectId, null).map((t) => t.id), ...rehomeThreads(ctx, projectId, main)]);
        if (report.conflicts.length) {
          return result("The merge hit conflicts. Resolve them in the main checkout, or ask the agent to.", report);
        }
        const target = report.target ?? "the default branch";
        const message = report.merged
          ? `Merged ${report.branch} into ${target}. ${target} is now the current branch.`
          : `${target} already has everything.`;
        return result(message, report);
      });
    },

    async getConflicts(place) {
      return conflicts.conflictState(await checkoutsOf(place));
    },

    resolveConflict(place, input) {
      return onConflicts(place, (checkouts) => conflicts.resolveConflict(checkouts, input));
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
        return result("Removed the worktree.", removed);
      });
    },
  };
}
