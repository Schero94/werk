import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { app } from "electron";
import type { WorktreeRepo, WorktreeResult, WorktreeStatus } from "../../shared/types";
import type { AppContext } from "../app-context";
import { gitRoots, moving, reconcile, rehomeThreads } from "../branch-sync";
import { currentBranch, defaultBranch } from "../git";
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
  | "removeWorktree"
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
        current: await wt.branchStatus(repos),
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
      return exclusive(projectId, async () => {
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
      });
    },

    syncWorktree(projectId, worktreeId, strategy) {
      return exclusive(projectId, async () => {
        const w = worktree(project(projectId), worktreeId);
        assertIdle(projectId, [worktreeId]);
        const report = await wt.syncWorktrees(w.repos, strategy);
        if (report.conflicts.length) {
          return result("The update hit conflicts. Resolve them in the worktree, or ask the agent to.", report);
        }
        const message = report.updated ? "Brought the base branch in." : "Already up to date.";
        return result(report.warnings.length && !report.updated ? "Nothing was updated." : message, report);
      });
    },

    syncCurrent(projectId, strategy) {
      return exclusive(projectId, async () => {
        const repos = await currentRepos(await requireRoots(project(projectId)));
        assertIdle(projectId, [null]);
        const report = await wt.syncWorktrees(repos, strategy);
        if (report.conflicts.length) {
          return result("The update hit conflicts. Resolve them in the main checkout, or ask the agent to.", report);
        }
        const message = report.updated ? "Brought the default branch in." : "Already up to date.";
        return result(report.warnings.length && !report.updated ? "Nothing was updated." : message, report);
      });
    },

    mergeWorktree(projectId, worktreeId, input) {
      return exclusive(projectId, async () => {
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
      });
    },

    removeWorktree(projectId, worktreeId, input) {
      return exclusive(projectId, async () => {
        const removed = await closeWorktree(projectId, worktreeId, input);
        return result("Removed the worktree.", removed);
      });
    },
  };
}
