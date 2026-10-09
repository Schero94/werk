import { existsSync, mkdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import type { BranchStatus, WorktreeRepo } from "../shared/types";
import {
  abortIntegration,
  addWorktree,
  aheadBehind,
  branchExists,
  changedFiles,
  checkout,
  currentBranch,
  defaultBranch,
  git,
  integrate,
  listWorktrees,
  previousBranch,
  removeWorktree,
  type Strategy,
  stash,
  stashApply,
  stashDrop,
} from "./git";

/**
 * Moving work between the current branch and worktrees. A branch can only be checked out in one place, so converting
 * moves it: the main checkout goes back to another branch and the worktree takes over, carrying uncommitted changes
 * along as a stash. Every step that can fail undoes what it did, and a stash is only dropped once it has applied.
 */

export interface Report {
  warnings: string[];
  conflicts: string[];
}

const name = (root: string) => basename(root);

/** Applies a stash and drops it; one that conflicts stays in the stash list and is reported. */
async function restore(cwd: string, sha: string | null, what: string, report: Report): Promise<void> {
  if (!sha) return;
  if (await stashApply(cwd, sha)) await stashDrop(cwd, sha);
  else report.warnings.push(`${what} conflicted when put back, so it was kept in the stash list (git stash list).`);
}

/** A fresh worktree on a new branch, cut from `from` or else each repository's current branch. */
export async function createWorktrees(
  roots: string[],
  dir: string,
  branch: string,
  from?: string,
): Promise<WorktreeRepo[]> {
  const done: WorktreeRepo[] = [];
  mkdirSync(dir, { recursive: true });
  try {
    const used = new Set<string>();
    for (const root of roots) {
      const base =
        (from && (await branchExists(root, from)) ? from : null) ??
        (await currentBranch(root)) ??
        (await defaultBranch(root));
      if (!base) throw new Error(`${name(root)} has no commits to branch from.`);
      if (await branchExists(root, branch)) throw new Error(`${name(root)} already has a branch called ${branch}.`);
      const path = join(dir, uniqueName(name(root), used));
      await addWorktree(root, path, branch, base);
      done.push({ repoRoot: root, path, branch, baseBranch: base, returnBranch: null });
    }
    return done;
  } catch (err) {
    for (const r of done) {
      await removeWorktree(r.repoRoot, r.path).catch(() => undefined);
      await git(r.repoRoot, ["branch", "-D", r.branch]).catch(() => undefined);
    }
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

function uniqueName(base: string, used: Set<string>): string {
  let n = base;
  for (let i = 2; used.has(n); i++) n = `${base}-${i}`;
  used.add(n);
  return n;
}

/**
 * Moves each repository's current branch into a worktree and puts the main checkout on another branch: `switchTo`,
 * else the branch it was on before, else the default branch, else a detached HEAD at the same commit.
 */
export async function convertToWorktrees(
  roots: string[],
  dir: string,
  switchTo: Record<string, string | null> = {},
): Promise<{ repos: WorktreeRepo[] } & Report> {
  const report: Report = { warnings: [], conflicts: [] };
  const done: WorktreeRepo[] = [];
  mkdirSync(dir, { recursive: true });
  try {
    const used = new Set<string>();
    for (const root of roots) {
      const branch = await currentBranch(root);
      if (!branch) throw new Error(`${name(root)} isn't on a branch (detached HEAD), so there is nothing to move.`);
      const path = join(dir, uniqueName(name(root), used));
      const target = await pickTarget(root, branch, switchTo[root]);
      await convertRepo(root, path, branch, target, report);
      done.push({
        repoRoot: root,
        path,
        branch,
        baseBranch: target ?? (await baseFor(root, branch)),
        returnBranch: target,
      });
    }
    return { repos: done, ...report };
  } catch (err) {
    for (const r of done) await bringBackRepo(r, { warnings: [], conflicts: [] }).catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

async function baseFor(root: string, branch: string): Promise<string | null> {
  const d = await defaultBranch(root);
  return d && d !== branch ? d : null;
}

async function pickTarget(root: string, branch: string, wanted: string | null | undefined): Promise<string | null> {
  if (wanted === null) return null;
  if (wanted && wanted !== branch && (await branchExists(root, wanted))) return wanted;
  const previous = await previousBranch(root);
  if (previous && previous !== branch) return previous;
  return baseFor(root, branch);
}

async function convertRepo(root: string, path: string, branch: string, target: string | null, report: Report) {
  const sha = (await changedFiles(root)).length ? await stash(root, `rokura: moving ${branch} to a worktree`) : null;
  let moved = false;
  try {
    await checkout(root, target);
    moved = true;
    await addWorktree(root, path, branch);
    await restore(path, sha, "Your uncommitted work", report);
  } catch (err) {
    if (existsSync(path)) await removeWorktree(root, path).catch(() => undefined);
    if (moved) await checkout(root, branch).catch(() => undefined);
    await restore(root, sha, "Your uncommitted work", report);
    throw err;
  }
}

/**
 * Brings each worktree's branch back into its main checkout and removes the worktree. Returns the branch each main
 * checkout was on, so the move can be undone.
 */
export async function bringBackWorktrees(
  repos: WorktreeRepo[],
): Promise<{ was: Record<string, string | null> } & Report> {
  const report: Report = { warnings: [], conflicts: [] };
  const was: Record<string, string | null> = {};
  const done: WorktreeRepo[] = [];
  try {
    for (const r of repos) {
      was[r.repoRoot] = await currentBranch(r.repoRoot);
      await bringBackRepo(r, report);
      done.push(r);
    }
  } catch (err) {
    // Put the repositories already brought back into their worktrees again.
    for (const r of done) {
      await convertRepo(r.repoRoot, r.path, r.branch, was[r.repoRoot] ?? null, { warnings: [], conflicts: [] }).catch(
        () => undefined,
      );
    }
    throw err;
  }
  return { was, ...report };
}

async function bringBackRepo(r: WorktreeRepo, report: Report): Promise<void> {
  const label = `${name(r.repoRoot)}'s ${r.branch}`;
  const present = existsSync(r.path);
  const worktreeStash =
    present && (await changedFiles(r.path)).length ? await stash(r.path, `rokura: moving ${r.branch} back`) : null;
  const mainStash = (await changedFiles(r.repoRoot)).length
    ? await stash(r.repoRoot, `rokura: before bringing ${r.branch} back`)
    : null;
  if (mainStash) {
    report.warnings.push(
      `The main checkout of ${name(r.repoRoot)} had uncommitted changes. They are kept in the stash list, not applied to ${r.branch}.`,
    );
  }
  let removed = false;
  try {
    await removeWorktree(r.repoRoot, r.path);
    removed = true;
    await checkout(r.repoRoot, r.branch);
  } catch (err) {
    if (removed) await addWorktree(r.repoRoot, r.path, r.branch).catch(() => undefined);
    if (worktreeStash) await restore(existsSync(r.path) ? r.path : r.repoRoot, worktreeStash, label, report);
    await restore(r.repoRoot, mainStash, "The main checkout's changes", { warnings: [], conflicts: [] });
    throw err;
  }
  await restore(r.repoRoot, worktreeStash, `Changes from ${label}`, report);
}

/** Brings each worktree's base branch into it. A dirty worktree is stashed around the update, and left alone on conflict. */
export async function syncWorktrees(repos: WorktreeRepo[], strategy: Strategy): Promise<Report & { updated: number }> {
  const report: Report & { updated: number } = { warnings: [], conflicts: [], updated: 0 };
  for (const r of repos) {
    if (!r.baseBranch || !(await branchExists(r.repoRoot, r.baseBranch))) continue;
    const { behind } = await aheadBehind(r.path, r.baseBranch, r.branch);
    if (behind === 0) continue;
    const dirty = (await changedFiles(r.path)).length > 0;
    const sha = dirty ? await stash(r.path, `rokura: updating ${r.branch} from ${r.baseBranch}`) : null;
    let conflicts: string[];
    try {
      conflicts = await integrate(r.path, r.baseBranch, strategy);
    } catch (err) {
      await restore(r.path, sha, "Your uncommitted work", report);
      throw err;
    }
    if (conflicts.length && sha) {
      // Can't leave a merge half done on top of work that was stashed away; undo it and let the user commit first.
      await abortIntegration(r.path, strategy);
      await restore(r.path, sha, "Your uncommitted work", report);
      report.warnings.push(
        `Updating ${name(r.repoRoot)} from ${r.baseBranch} conflicts in ${conflicts.join(", ")}. Nothing was changed; commit your work first, then update, and the conflicts can be resolved in place.`,
      );
      continue;
    }
    if (conflicts.length) {
      report.conflicts.push(...conflicts.map((f) => `${name(r.repoRoot)}/${f}`));
      continue;
    }
    await restore(r.path, sha, "Your uncommitted work", report);
    report.updated++;
  }
  return report;
}

/** Brings each worktree's branch into its base: updated first if behind, then fast-forwarded. Needs committed work. */
export async function landWorktrees(repos: WorktreeRepo[], strategy: Strategy): Promise<Report & { landed: number }> {
  const report: Report & { landed: number } = { warnings: [], conflicts: [], landed: 0 };
  for (const r of repos) {
    if (!r.baseBranch) throw new Error(`${r.branch} has no base branch to land into.`);
    if ((await changedFiles(r.path)).length) {
      throw new Error(`${name(r.repoRoot)} has uncommitted changes in the worktree. Commit them first.`);
    }
  }
  for (const r of repos) {
    const base = r.baseBranch!;
    const { behind } = await aheadBehind(r.path, base, r.branch);
    if (behind > 0) {
      const conflicts = await integrate(r.path, base, strategy);
      if (conflicts.length) {
        report.conflicts.push(...conflicts.map((f) => `${name(r.repoRoot)}/${f}`));
        return report;
      }
    }
    const { ahead } = await aheadBehind(r.path, base, r.branch);
    if (ahead === 0) continue;
    // A branch that is checked out must be advanced from where it is checked out; any other can be moved in place.
    const holder = (await listWorktrees(r.repoRoot)).find((w) => w.branch === base);
    if (holder) {
      if ((await changedFiles(holder.path)).length) {
        throw new Error(`${base} has uncommitted changes in ${holder.path}, so ${r.branch} can't be landed into it.`);
      }
      await git(holder.path, ["merge", "--ff-only", r.branch]);
    } else {
      await git(r.repoRoot, ["fetch", ".", `${r.branch}:${base}`]);
    }
    report.landed++;
  }
  return report;
}

/** Removes worktrees. Without `force`, one with uncommitted changes stops it before anything is removed. */
export async function removeWorktrees(
  repos: WorktreeRepo[],
  options: { deleteBranch: boolean; force: boolean },
): Promise<Report> {
  const report: Report = { warnings: [], conflicts: [] };
  if (!options.force) {
    for (const r of repos) {
      if (existsSync(r.path) && (await changedFiles(r.path)).length) {
        throw new Error(`${name(r.repoRoot)}'s worktree has uncommitted changes. Commit them or discard them first.`);
      }
    }
  }
  for (const r of repos) {
    await removeWorktree(r.repoRoot, r.path);
    if (options.deleteBranch) {
      // -d refuses a branch that isn't merged, which is what keeps unlanded commits from being lost.
      await git(r.repoRoot, ["branch", "-d", r.branch]).catch(() =>
        report.warnings.push(`Branch ${r.branch} in ${name(r.repoRoot)} was kept: it has commits that aren't merged.`),
      );
    }
  }
  return report;
}

export async function branchStatus(repos: WorktreeRepo[]): Promise<BranchStatus> {
  const status: BranchStatus = { dirty: 0, ahead: 0, behind: 0, missing: false };
  for (const r of repos) {
    if (!existsSync(r.path)) {
      status.missing = true;
      continue;
    }
    status.dirty += (await changedFiles(r.path).catch(() => [])).length;
    if (r.baseBranch) {
      const { ahead, behind } = await aheadBehind(r.path, r.baseBranch, r.branch);
      status.ahead += ahead;
      status.behind += behind;
    }
  }
  return status;
}

/**
 * Trades places: each repository's main checkout takes the worktree's branch, and the worktree takes the branch the
 * main checkout was on. Uncommitted work stays with its branch. It is its own inverse, so doing it again swaps back.
 */
export async function swapWorktrees(repos: WorktreeRepo[]): Promise<{ repos: WorktreeRepo[] } & Report> {
  const report: Report = { warnings: [], conflicts: [] };
  const done: { was: WorktreeRepo; now: WorktreeRepo }[] = [];
  try {
    for (const r of repos) {
      if (!existsSync(r.path)) {
        throw new Error(`${name(r.repoRoot)}'s worktree folder is missing, so there is nothing to swap with.`);
      }
      const main = await currentBranch(r.repoRoot);
      if (!main) throw new Error(`${name(r.repoRoot)} isn't on a branch (detached HEAD), so it can't be swapped.`);
      await swapRepo(r, main, r.branch, report);
      done.push({ was: r, now: { ...r, branch: main, baseBranch: r.baseBranch === main ? null : r.baseBranch } });
    }
  } catch (err) {
    // The main checkout now has what the worktree had; swapping the same pair again puts each branch back.
    for (const { was, now } of done.reverse()) {
      await swapRepo(now, was.branch, now.branch, { warnings: [], conflicts: [] }).catch(() => undefined);
    }
    throw err;
  }
  return { repos: done.map((d) => d.now), ...report };
}

/** Puts `incoming` in the main checkout and `outgoing`, which the main checkout has now, in the worktree. */
async function swapRepo(r: WorktreeRepo, outgoing: string, incoming: string, report: Report): Promise<void> {
  const none: Report = { warnings: [], conflicts: [] };
  const mainStash = (await changedFiles(r.repoRoot)).length
    ? await stash(r.repoRoot, `rokura: swapping ${outgoing}`)
    : null;
  const wtStash = (await changedFiles(r.path)).length ? await stash(r.path, `rokura: swapping ${incoming}`) : null;
  try {
    // A branch is only free once nothing has it checked out, so the worktree lets go first.
    await checkout(r.path, null);
    await checkout(r.repoRoot, incoming);
    await checkout(r.path, outgoing);
  } catch (err) {
    await checkout(r.path, null).catch(() => undefined);
    await checkout(r.repoRoot, outgoing).catch(() => undefined);
    await checkout(r.path, incoming).catch(() => undefined);
    await restore(r.repoRoot, mainStash, "The main checkout's changes", none);
    await restore(r.path, wtStash, "The worktree's changes", none);
    throw err;
  }
  await restore(r.path, mainStash, `Changes that were on ${outgoing}`, report);
  await restore(r.repoRoot, wtStash, `Changes that were on ${incoming}`, report);
}
