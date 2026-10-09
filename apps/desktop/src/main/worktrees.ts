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
  removeWorktree,
  type Strategy,
  stash,
  stashApply,
  stashDrop,
} from "./git";

/**
 * Worktrees: creating, bringing back to the current branch, updating and removing them. A branch can only be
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
      done.push({ repoRoot: root, path, branch, baseBranch: base });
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

/** Brings each worktree's branch back into its main checkout and removes the worktree. */
export async function bringBackWorktrees(repos: WorktreeRepo[]): Promise<Report> {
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
    // Best effort: put the repositories already brought back on their old branch and recreate their worktrees.
    for (const r of done) {
      await checkout(r.repoRoot, was[r.repoRoot] ?? null).catch(() => undefined);
      await addWorktree(r.repoRoot, r.path, r.branch).catch(() => undefined);
    }
    throw err;
  }
  return report;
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
