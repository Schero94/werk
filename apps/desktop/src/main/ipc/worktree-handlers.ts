import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { app } from "electron";
import type { WorktreeRepo, WorktreeResult, WorktreeStatus } from "../../shared/types";
import type { AppContext } from "../app-context";
import { currentBranch, repoRoot } from "../git";
import type { StoredProject } from "../stores/workspace-store";
import * as wt from "../worktrees";
import type { Handlers } from "./register";

type WorktreeHandlers = Pick<
  Handlers,
  | "getWorktreeStatus"
  | "createWorktree"
  | "moveToWorktree"
  | "moveToCurrent"
  | "swapWorktree"
  | "syncWorktree"
  | "landWorktree"
  | "removeWorktree"
>;

export function worktreeHandlers(ctx: AppContext): WorktreeHandlers {
  const { store } = ctx;
  /** Projects with a move, update or removal under way; two at once could trip over each other's checkouts. */
  const working = new Set<string>();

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

  /** The git repositories among the project's folders, each once. */
  async function gitRoots(p: StoredProject): Promise<string[]> {
    const roots = new Set<string>();
    for (const a of p.artifacts) {
      const root = existsSync(a.path) ? await repoRoot(a.path) : null;
      if (root) roots.add(root);
    }
    return [...roots];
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
    if (working.has(projectId)) throw new Error("Another worktree operation on this project is still running.");
    working.add(projectId);
    try {
      return await fn();
    } finally {
      working.delete(projectId);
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

  const result = (
    message: string,
    parts: Partial<WorktreeResult> & { warnings?: string[]; conflicts?: string[] } = {},
  ): WorktreeResult => ({ message, warnings: [], conflicts: [], worktreeId: null, undo: null, ...parts });

  return {
    async getWorktreeStatus(projectId): Promise<WorktreeStatus> {
      const p = project(projectId);
      const roots = await gitRoots(p);
      const repos: WorktreeRepo[] = roots.map((r) => ({
        repoRoot: r,
        path: r,
        branch: "",
        baseBranch: null,
        returnBranch: null,
      }));
      const worktrees: WorktreeStatus["worktrees"] = {};
      for (const w of p.worktrees ?? []) worktrees[w.id] = await wt.branchStatus(w.repos);
      return {
        git: roots.length > 0,
        branch: roots[0] ? await currentBranch(roots[0]) : null,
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

    moveToWorktree(projectId, input) {
      return exclusive(projectId, async () => {
        const p = project(projectId);
        const roots = await requireRoots(p);
        assertIdle(projectId, [null]);
        const id = randomUUID();
        const moved = await wt.convertToWorktrees(roots, dirFor(projectId, id), input.switchTo);
        store.addWorktree(projectId, { id, origin: "converted", createdAt: Date.now(), repos: moved.repos });
        const threadIds = threadsIn(projectId, null)
          .filter((t) => input.threadIds.includes(t.id))
          .map((t) => t.id);
        store.setThreadsWorktree(threadIds, id);
        changed(threadIds);
        const names = moved.repos.map((r) => r.branch).join(", ");
        return result(`Moved ${names} into a worktree.`, {
          warnings: moved.warnings,
          worktreeId: id,
          undo: { kind: "toCurrent", worktreeId: id },
        });
      });
    },

    moveToCurrent(projectId, worktreeId) {
      return exclusive(projectId, async () => {
        const p = project(projectId);
        const w = worktree(p, worktreeId);
        assertIdle(projectId, [null, worktreeId]);
        const threadIds = threadsIn(projectId, worktreeId).map((t) => t.id);
        const back = await wt.bringBackWorktrees(w.repos);
        store.removeWorktree(projectId, worktreeId);
        changed(threadIds);
        return result(`Moved ${w.repos.map((r) => r.branch).join(", ")} back to the current branch.`, {
          warnings: back.warnings,
          undo: { kind: "toWorktree", threadIds, switchTo: back.was },
        });
      });
    },

    swapWorktree(projectId, worktreeId) {
      return exclusive(projectId, async () => {
        const w = worktree(project(projectId), worktreeId);
        assertIdle(projectId, [null, worktreeId]);
        const swapped = await wt.swapWorktrees(w.repos);
        store.updateWorktreeRepos(projectId, worktreeId, swapped.repos);
        // Threads belong to their branch, so each group's threads go where its branch went.
        const mainThreads = threadsIn(projectId, null).map((t) => t.id);
        const wtThreads = threadsIn(projectId, worktreeId).map((t) => t.id);
        store.setThreadsWorktree(mainThreads, worktreeId);
        store.setThreadsWorktree(wtThreads, null);
        changed([...mainThreads, ...wtThreads]);
        const nowInMain = w.repos.map((r) => r.branch).join(", ");
        const nowInWorktree = swapped.repos.map((r) => r.branch).join(", ");
        return result(`The current branch is now ${nowInMain}. The worktree holds ${nowInWorktree}.`, {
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

    landWorktree(projectId, worktreeId, input) {
      return exclusive(projectId, async () => {
        const p = project(projectId);
        const w = worktree(p, worktreeId);
        assertIdle(projectId, [worktreeId, null]);
        const landed = await wt.landWorktrees(w.repos, input.strategy);
        if (landed.conflicts.length) {
          return result("Bringing the base branch in hit conflicts. Resolve them, then land again.", landed);
        }
        const into = w.repos.map((r) => r.baseBranch).join(", ");
        if (!input.remove) return result(landed.landed ? `Landed into ${into}.` : "Nothing to land.", landed);
        const threadIds = threadsIn(projectId, worktreeId).map((t) => t.id);
        const removed = await wt.removeWorktrees(w.repos, { deleteBranch: true, force: false });
        store.removeWorktree(projectId, worktreeId);
        changed(threadIds);
        return result(`Landed into ${into} and removed the worktree.`, {
          warnings: [...landed.warnings, ...removed.warnings],
        });
      });
    },

    removeWorktree(projectId, worktreeId, input) {
      return exclusive(projectId, async () => {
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
        return result("Removed the worktree.", removed);
      });
    },
  };
}
