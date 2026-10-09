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
  removeWorktree,
  type Strategy,
  stash,
  stashApply,
  stashDrop,
} from "./git";

/**
 * Worktrees: creating, swapping with the current branch, updating, landing and removing them. A branch can only be
 * checked out in one place. Every step that can fail undoes what it did, and a stash is only dropped once it has
 * applied.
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

/** A merge that can go ahead once the user agrees to something; says what, so the UI can offer it. */
export class MergeBlockedError extends Error {
  constructor(
    message: string,
    readonly commit: boolean,
    readonly switchTo: string | null,
  ) {
    super(message);
  }
}

/**
 * Merges each worktree's branch into the repository's default branch, in the main checkout. Everything is checked
 * before anything changes. Uncommitted work in a worktree, or a main checkout on another branch, stops it with a
 * `MergeBlockedError` unless `commit` / `switchMain` say the user agreed to fix that. A conflict is left in the main
 * checkout to resolve.
 */
export async function mergeWorktrees(
  repos: WorktreeRepo[],
  options: { commit: boolean; switchMain: boolean },
): Promise<Report & { merged: number; target: string | null }> {
  const report: Report & { merged: number; target: string | null } = {
    warnings: [],
    conflicts: [],
    merged: 0,
    target: null,
  };
  const plan: { r: WorktreeRepo; target: string; dirty: boolean; here: string | null }[] = [];
  const blocked: string[] = [];
  let needCommit = false;
  let switchTo: string | null = null;
  for (const r of repos) {
    const target = await defaultBranch(r.repoRoot);
    if (!target) throw new Error(`${name(r.repoRoot)} has no default branch to merge into.`);
    if (target === r.branch) throw new Error(`${r.branch} is the default branch; there is nothing to merge it into.`);
    if (!existsSync(r.path)) throw new Error(`${name(r.repoRoot)}'s worktree folder is missing.`);
    const dirty = (await changedFiles(r.path)).length > 0;
    const here = await currentBranch(r.repoRoot);
    if (dirty && !options.commit) {
      needCommit = true;
      blocked.push(`${r.branch} has uncommitted changes that wouldn't be merged`);
    }
    if (here !== target && !options.switchMain) {
      switchTo = target;
      blocked.push(`the current branch is ${here ?? "a detached HEAD"}, not ${target}`);
    }
    plan.push({ r, target, dirty, here });
  }
  if (blocked.length) {
    throw new MergeBlockedError(`Can't merge yet: ${blocked.join(", and ")}.`, needCommit, switchTo);
  }

  for (const { r, target, dirty, here } of plan) {
    report.target = target;
    if (dirty) {
      await git(r.path, ["add", "--all"]);
      await git(r.path, ["commit", "-m", `Work in progress on ${r.branch}`]);
    }
    if ((await aheadBehind(r.repoRoot, target, r.branch)).ahead === 0) continue;
    // Uncommitted work in the main checkout travels with it to the other branch and back.
    const moving = here !== target;
    const mainDirty = moving && (await changedFiles(r.repoRoot)).length > 0;
    const sha = mainDirty ? await stash(r.repoRoot, `rokura: merging ${r.branch} into ${target}`) : null;
    try {
      if (moving) await checkout(r.repoRoot, target);
    } catch (err) {
      await restore(r.repoRoot, sha, "Your uncommitted work", report);
      throw err;
    }
    const conflicts = await integrate(r.repoRoot, r.branch, "merge");
    if (conflicts.length) {
      report.conflicts.push(...conflicts.map((f) => `${name(r.repoRoot)}/${f}`));
      if (sha)
        report.warnings.push(
          "Your earlier uncommitted work is in the stash list (git stash list) until the merge is resolved.",
        );
      continue;
    }
    report.merged++;
    await restore(r.repoRoot, sha, "Your uncommitted work", report);
  }
  return report;
}

/**
 * Merges the branch checked out in each main checkout into the repository's default branch, and leaves the main
 * checkout on the default branch. Everything is checked before anything changes. Uncommitted work stops it with a
 * `MergeBlockedError` unless `commit` says the user agreed to commit it first. The default branch must not be checked
 * out in another folder, since git won't check it out twice. A conflict is left in the main checkout to resolve.
 */
export async function mergeCurrent(
  roots: string[],
  options: { commit: boolean },
): Promise<Report & { merged: number; target: string | null; branch: string | null }> {
  const report: Report & { merged: number; target: string | null; branch: string | null } = {
    warnings: [],
    conflicts: [],
    merged: 0,
    target: null,
    branch: null,
  };
  const plan: { root: string; branch: string; target: string; dirty: boolean }[] = [];
  const dirtyBranches: string[] = [];
  for (const root of roots) {
    const branch = await currentBranch(root);
    if (!branch) throw new Error(`${name(root)} isn't on a branch (detached HEAD), so there is nothing to merge.`);
    const target = await defaultBranch(root);
    if (!target) throw new Error(`${name(root)} has no default branch to merge into.`);
    if (branch === target) throw new Error(`${branch} is the default branch; there is nothing to merge it into.`);
    const elsewhere = (await listWorktrees(root)).find((w) => w.branch === target);
    if (elsewhere) {
      throw new Error(
        `${target} is checked out in another folder (${elsewhere.path}), so ${name(root)} can't switch to it. Merge from there instead.`,
      );
    }
    const dirty = (await changedFiles(root)).length > 0;
    if (dirty && !options.commit) dirtyBranches.push(branch);
    plan.push({ root, branch, target, dirty });
  }
  if (dirtyBranches.length) {
    throw new MergeBlockedError(
      `Can't merge yet: ${dirtyBranches.join(", ")} has uncommitted changes that wouldn't be merged.`,
      true,
      null,
    );
  }

  for (const { root, branch, target, dirty } of plan) {
    report.target = target;
    report.branch = branch;
    if (dirty) {
      await git(root, ["add", "--all"]);
      await git(root, ["commit", "-m", `Work in progress on ${branch}`]);
    }
    if ((await aheadBehind(root, target, branch)).ahead === 0) continue;
    await checkout(root, target);
    const conflicts = await integrate(root, branch, "merge");
    if (conflicts.length) {
      report.conflicts.push(...conflicts.map((f) => `${name(root)}/${f}`));
      continue;
    }
    report.merged++;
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
