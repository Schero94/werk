import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { app, shell } from "electron";
import type { BranchChoice, FolderTarget, WorktreeRepo, WorktreeResult, WorktreeStatus } from "../../shared/types";
import type { AppContext } from "../app-context";
import { sandboxMounts } from "../artifacts";
import { gitRoots, moving, reconcile, rehomeThreads } from "../branch-sync";
import * as conflicts from "../conflicts";
import {
  aheadBehind,
  allBranches,
  branchExists,
  changedFiles,
  currentBranch,
  defaultBranch,
  headCommit,
  listWorktrees,
  localBranches,
  remoteNames,
  splitRemoteRef,
  stash,
} from "../git";
import type { StoredProject } from "../stores/workspace-store";
import * as wt from "../worktrees";
import type { Handlers } from "./register";

type WorktreeHandlers = Pick<
  Handlers,
  | "getWorktreeStatus"
  | "createWorktree"
  | "listBranches"
  | "listFolderBranches"
  | "setFolderBranch"
  | "openPlace"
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

  const report0 = (): wt.Report => ({ warnings: [], conflicts: [] });

  const result = (
    message: string,
    parts: Partial<WorktreeResult> & { warnings?: string[]; conflicts?: string[] } = {},
  ): WorktreeResult => ({
    message,
    warnings: [],
    conflicts: [],
    worktreeId: null,
    switchBack: null,
    blocked: null,
    ...parts,
  });

  /** What the project folder shows now: its branch, the worktree it was set to show (if it still shows that commit), or
   * null when it is detached somewhere else. */
  async function folderNow(p: StoredProject, root: string): Promise<FolderTarget | null> {
    const branch = await currentBranch(root);
    if (branch) return { kind: "branch", branch };
    const showing = p.showing;
    if (!showing || !p.worktrees?.some((w) => w.id === showing.worktreeId)) return null;
    const head = await headCommit(root).catch(() => null);
    return head === showing.commit ? { kind: "worktree", worktreeId: showing.worktreeId } : null;
  }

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
        { ...rest, blocked: { commit: true, switchTo: null, setAside: null } },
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

  /**
   * Trades the current branch and a worktree's branch, and moves threads after them. Callers hold the project's lock.
   * Only a merge into a default branch that an older version of the app left in a worktree still needs it; the folder's
   * branch is otherwise set with `setFolderBranch`, which never moves branches between folders.
   */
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
        return result(err.message, { blocked: { commit: err.commit, switchTo: err.switchTo, setAside: null } });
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
      const now = roots[0] ? await folderNow(p, roots[0]) : null;
      let showing: WorktreeStatus["showing"] = null;
      if (now?.kind === "worktree" && p.showing) {
        const branch = p.worktrees?.find((w) => w.id === now.worktreeId)?.repos[0]?.branch;
        const { ahead } = branch ? await aheadBehind(roots[0]!, p.showing.commit, branch) : { ahead: 0 };
        showing = { worktreeId: now.worktreeId, newCommits: ahead };
      }
      const current = await wt.branchStatus(repos);
      return {
        git: roots.length > 0,
        branch: roots[0] ? await currentBranch(roots[0]) : null,
        defaultBranch: roots[0] ? await defaultBranch(roots[0]) : null,
        // Mid-rebase a checkout is on no branch, so it isn't in `repos`; its conflicts are counted all the same.
        // Uncommitted changes count while detached too, as they stop the folder from switching.
        current: {
          ...current,
          dirty: repos.length ? current.dirty : await uncommitted(roots),
          ...(await wt.conflictSummary(roots)),
        },
        worktrees,
        showing,
      };
    },

    async listFolderBranches(projectId) {
      const p = project(projectId);
      const root = (await gitRoots(p))[0];
      if (!root) return [];
      // git lists the main checkout first; a branch any other checkout has can't be checked out in the folder too.
      const held = new Set((await listWorktrees(root)).slice(1).map((w) => w.branch));
      const fallback = await defaultBranch(root);
      const names = (await localBranches(root, 60)).filter((b) => !held.has(b) && b !== fallback);
      const all = fallback && !held.has(fallback) ? [fallback, ...names] : names;
      return all.slice(0, 30).map((name) => ({ name, isDefault: name === fallback }));
    },

    async setFolderBranch(projectId, target, input) {
      await reconcile(ctx, projectId);
      return exclusive(projectId, async () => {
        const p = project(projectId);
        const roots = await requireRoots(p);
        assertIdle(projectId, [null]);
        const before = await folderNow(p, roots[0]!);
        let moves: wt.FolderMove[];
        const warnings: string[] = [];
        let label: string;
        if (target.kind === "branch") {
          if (!(await branchExists(roots[0]!, target.branch)))
            throw new Error(`There's no branch called ${target.branch}.`);
          moves = [];
          for (const root of roots) {
            if (await branchExists(root, target.branch)) moves.push({ root, branch: target.branch });
            else warnings.push(`${root} has no ${target.branch} branch, so it stayed where it was.`);
          }
          label = target.branch;
        } else {
          const w = worktree(p, target.worktreeId);
          moves = w.repos.map((r) => ({ root: r.repoRoot, detach: r.branch }));
          label = w.repos.map((r) => r.branch).join(", ");
        }
        const report = await wt.switchFolder(moves, input.stash);
        const main = await currentBranch(roots[0]!);
        store.setFolderState(
          projectId,
          main,
          target.kind === "worktree"
            ? { worktreeId: target.worktreeId, commit: await headCommit(roots[0]!) }
            : undefined,
        );
        // Threads on the branch the folder is on now come to it; the ones on the branch it left wait for that branch.
        changed([...threadsIn(projectId, null).map((t) => t.id), ...rehomeThreads(ctx, projectId, main)]);
        const where = folderPath(p) ?? "The project folder";
        const message =
          target.kind === "worktree"
            ? `${where} now shows ${label}'s latest commit. The branch stays in its worktree; commit there.`
            : `${where} is now on ${label}.`;
        return result(message, { warnings: [...warnings, ...report.warnings], switchBack: before });
      });
    },

    async openPlace(place) {
      const p = project(place.projectId);
      const w = place.worktreeId ? worktree(p, place.worktreeId) : undefined;
      const dir = sandboxMounts(p.artifacts, w)[0]?.path;
      if (!dir || !existsSync(dir)) throw new Error("That folder doesn't exist any more.");
      const error = await shell.openPath(dir);
      if (error) throw new Error(error);
    },

    createWorktree(projectId, input) {
      return exclusive(projectId, async () => {
        const p = project(projectId);
        const roots = await requireRoots(p);
        const id = randomUUID();
        const branch = input.branch ?? `rokura/${id.slice(0, 8)}`;
        const repos = input.existing
          ? await wt.existingBranchWorktrees(roots, dirFor(projectId, id), input.existing)
          : await wt.createWorktrees(roots, dirFor(projectId, id), branch, input.from);
        store.addWorktree(projectId, { id, origin: "created", createdAt: Date.now(), repos });
        // Threads that were waiting for that branch carry on in its worktree.
        changed(rehomeThreads(ctx, projectId, await currentBranch(roots[0]!)));
        ctx.activate(projectId, null, id);
        const on = repos[0]?.branch ?? branch;
        const tracking = input.existing && on !== input.existing ? `, tracking ${input.existing}` : "";
        return result(`Created a worktree on ${on}${tracking}.`, { worktreeId: id });
      });
    },

    async listBranches(projectId, query) {
      const p = project(projectId);
      const root = (await gitRoots(p))[0];
      if (!root) return [];
      const checkouts = await listWorktrees(root);
      // git lists the main checkout first: its branch is the project folder's, the others are in worktrees.
      const where = new Map(checkouts.map((w, i) => [w.branch, i === 0 ? "in project folder" : "has a worktree"]));
      const main = await defaultBranch(root);
      const all = await allBranches(root);
      const locals = new Set(all.filter((b) => b.kind === "local").map((b) => b.name));
      const remotes = await remoteNames(root);
      const q = query.trim().toLowerCase();
      const out: BranchChoice[] = [];
      const counts = { local: 0, remote: 0 };
      for (const b of all) {
        if (q && !b.name.toLowerCase().includes(q)) continue;
        if (counts[b.kind] >= 60) continue;
        counts[b.kind]++;
        let taken: string | null = null;
        if (b.kind === "local") taken = where.get(b.name) ?? null;
        else {
          const local = splitRemoteRef(remotes, b.name)?.branch;
          if (local && locals.has(local)) taken = "you have it locally";
        }
        out.push({ ...b, taken, isDefault: b.kind === "local" && b.name === main });
      }
      // The default branch leads the local ones, as the usual place to start from.
      return out.sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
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
          const needCommit = dirty.some(Boolean) && !input.commit;
          // The default branch's own uncommitted work would get in the merge's way, so it is set aside and put back after.
          const held: WorktreeRepo[] = [];
          for (const r of home.repos) if ((await changedFiles(r.path)).length > 0) held.push(r);
          const heldBranches = held.map((r) => r.branch).join(", ");
          const needSetAside = held.length > 0 && !input.setAside;
          if (needCommit || needSetAside) {
            const reasons: string[] = [];
            if (needCommit) {
              const branches = (await Promise.all(roots.map((root) => currentBranch(root)))).filter(Boolean).join(", ");
              reasons.push(`${branches} has uncommitted changes that wouldn't be merged`);
            }
            if (needSetAside) reasons.push(`${heldBranches} has uncommitted changes in its worktree`);
            return result(`Can't merge yet: ${reasons.join(", and ")}.`, {
              blocked: { commit: needCommit, switchTo: null, setAside: needSetAside ? heldBranches : null },
            });
          }

          const stashes: { r: WorktreeRepo; sha: string | null }[] = [];
          try {
            for (const r of held) stashes.push({ r, sha: await stash(r.path, `rokura: merging into ${r.branch}`) });
          } catch (err) {
            for (const { r, sha } of stashes)
              await wt.restore(r.path, sha, `${r.branch}'s uncommitted changes`, report0());
            throw err;
          }
          let swapped: WorktreeResult;
          try {
            swapped = await swap(projectId, home.id);
          } catch (err) {
            // The swap undid itself, so the default branch is still in the worktree; its changes go back there.
            for (const { r, sha } of stashes)
              await wt.restore(r.path, sha, `${r.branch}'s uncommitted changes`, report0());
            throw err;
          }
          // From here the default branch is in the main checkout, so that is where its changes go back.
          const putBack = report0();
          let landed: WorktreeResult;
          try {
            landed = await land(projectId, home.id, { commit: input.commit, switchMain: false });
          } catch (err) {
            for (const { r, sha } of stashes) {
              await wt.restore(r.repoRoot, sha, `${r.branch}'s uncommitted changes`, putBack);
            }
            throw err;
          }
          if (stashes.some((s) => s.sha) && landed.conflicts.length) {
            putBack.warnings.push(
              `${heldBranches}'s uncommitted changes are in the stash list (git stash list) until the merge is resolved.`,
            );
          } else {
            for (const { r, sha } of stashes) {
              await wt.restore(r.repoRoot, sha, `${r.branch}'s uncommitted changes`, putBack);
            }
          }
          return { ...landed, warnings: [...swapped.warnings, ...landed.warnings, ...putBack.warnings] };
        }

        let report: Awaited<ReturnType<typeof wt.mergeCurrent>>;
        try {
          report = await wt.mergeCurrent(roots, input);
        } catch (err) {
          if (err instanceof wt.MergeBlockedError) {
            return result(err.message, { blocked: { commit: err.commit, switchTo: err.switchTo, setAside: null } });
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

/** The project's first folder, where its branch is checked out, as the user would type it (home as ~). */
function folderPath(p: StoredProject): string | null {
  const dir = sandboxMounts(p.artifacts)[0]?.path;
  if (!dir) return null;
  const home = homedir();
  return dir === home || dir.startsWith(`${home}/`) ? `~${dir.slice(home.length)}` : dir;
}

/** Uncommitted files across the repositories, for a folder that isn't on a branch (`branchStatus` skips those). */
async function uncommitted(roots: string[]): Promise<number> {
  let n = 0;
  for (const root of roots) n += (await changedFiles(root).catch(() => [])).length;
  return n;
}
