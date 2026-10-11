import { existsSync, mkdirSync, rmSync } from "node:fs";
import { basename, join } from "node:path";
import type { BranchStatus, WorktreeRepo } from "../shared/types";
import {
  abortIntegration,
  aheadBehind,
  branchExists,
  changedFiles,
  checkout,
  currentBranch,
  defaultBranch,
  detachAt,
  findStash,
  git,
  headCommit,
  integrate,
  integrationInProgress,
  listWorktrees,
  remoteBranchExists,
  removeWorktree,
  type Strategy,
  splitRemoteBranch,
  stash,
  stashApply,
  stashDrop,
  undoStashApply,
  unmergedFiles,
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
export async function restore(cwd: string, sha: string | null, what: string, report: Report): Promise<void> {
  if (!sha) return;
  if (await stashApply(cwd, sha)) await stashDrop(cwd, sha);
  else report.warnings.push(`${what} conflicted when put back, so it was kept in the stash list (git stash list).`);
}

/**
 * A fresh worktree on a new branch, cut from `from` (a local or remote branch) or else each repository's current branch.
 * The branch's base is what it was cut from.
 */
export async function createWorktrees(
  roots: string[],
  dir: string,
  branch: string,
  from?: string,
): Promise<WorktreeRepo[]> {
  return addWorktrees(roots, dir, async (root) => {
    const known = from && ((await branchExists(root, from)) || (await remoteBranchExists(root, from)));
    const base = (known ? from : null) ?? (await currentBranch(root)) ?? (await defaultBranch(root));
    if (!base) throw new Error(`${name(root)} has no commits to branch from.`);
    if (await branchExists(root, branch)) throw new Error(`${name(root)} already has a branch called ${branch}.`);
    return { branch, args: (path) => ["worktree", "add", "-b", branch, path, base], created: true, base };
  });
}

/**
 * A worktree on a branch that exists already: a local one, or a remote one (`origin/x`), which gets a local branch of
 * the same name that tracks it. Its base is the default branch. A repository of the project without that branch gets a
 * new one of the same name, cut from its current branch, so every repository's worktree is on the same name.
 */
export async function existingBranchWorktrees(roots: string[], dir: string, existing: string): Promise<WorktreeRepo[]> {
  const first = roots[0];
  if (!first) throw new Error("None of this project's folders is a git repository.");
  const remote = (await branchExists(first, existing)) ? null : await splitRemoteBranch(first, existing);
  if (!remote && !(await branchExists(first, existing))) throw new Error(`There's no branch called ${existing}.`);
  const branch = remote?.branch ?? existing;
  if (remote && (await branchExists(first, branch))) {
    throw new Error(`There's a local ${branch} already. Pick it from the local branches instead.`);
  }
  return addWorktrees(roots, dir, async (root) => {
    const fallback = async () => (await currentBranch(root)) ?? (await defaultBranch(root));
    const main = await defaultBranch(root);
    const base = main && main !== branch ? main : null;
    if (!remote && (await branchExists(root, branch))) {
      return { branch, args: (path) => ["worktree", "add", path, branch], created: false, base };
    }
    if (remote && !(await branchExists(root, branch)) && (await remoteBranchExists(root, existing))) {
      return {
        branch,
        args: (path) => ["worktree", "add", "--track", "-b", branch, path, existing],
        created: true,
        base,
      };
    }
    const start = await fallback();
    if (!start) throw new Error(`${name(root)} has no commits to branch from.`);
    if (await branchExists(root, branch)) throw new Error(`${name(root)} already has a branch called ${branch}.`);
    return { branch, args: (path) => ["worktree", "add", "-b", branch, path, start], created: true, base: start };
  });
}

interface WorktreePlan {
  branch: string;
  /** The `git worktree add` arguments for the folder it goes in. */
  args: (path: string) => string[];
  /** The branch is new, so undoing a failure deletes it; an existing one is always kept. */
  created: boolean;
  base: string | null;
}

/** Adds a worktree in each repository as `plan` says, in folders under `dir`; a failure takes all of them back down. */
async function addWorktrees(
  roots: string[],
  dir: string,
  plan: (root: string) => Promise<WorktreePlan>,
): Promise<WorktreeRepo[]> {
  const done: { repo: WorktreeRepo; created: boolean }[] = [];
  mkdirSync(dir, { recursive: true });
  try {
    const used = new Set<string>();
    for (const root of roots) {
      const p = await plan(root);
      const path = join(dir, uniqueName(name(root), used));
      await git(root, p.args(path));
      done.push({
        repo: { repoRoot: root, path, branch: p.branch, baseBranch: p.base, returnBranch: null },
        created: p.created,
      });
    }
    return done.map((d) => d.repo);
  } catch (err) {
    for (const { repo: r, created } of done) {
      await removeWorktree(r.repoRoot, r.path).catch(() => undefined);
      if (created) await git(r.repoRoot, ["branch", "-D", r.branch]).catch(() => undefined);
    }
    rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

/** What a project folder's uncommitted changes are stashed as while it is away from `branch`. */
export const folderStash = (branch: string) => `rokura: project folder on ${branch}`;

/** Where a repository's main checkout should go: a branch to check out, or a ref whose commit to show detached. */
export type FolderMove = { root: string; branch: string } | { root: string; detach: string };

/**
 * Points each repository's main checkout somewhere else, for "set the project folder's branch". Uncommitted changes stop
 * it unless `stashChanges`; then they are stashed under the branch they were on, and a branch's stash comes back when
 * the folder returns to it. Showing a worktree's commit detached leaves its branch where it is. A failure puts every
 * repository back as it was, its changes included.
 */
export async function switchFolder(moves: FolderMove[], stashChanges: boolean): Promise<Report> {
  const report: Report = { warnings: [], conflicts: [] };
  const before = await Promise.all(
    moves.map(async (m) => ({
      branch: await currentBranch(m.root),
      commit: await headCommit(m.root),
      dirty: (await changedFiles(m.root)).length > 0,
    })),
  );
  // Checked for every repository first, so a refusal leaves all of them alone.
  const dirty = moves.filter((_, i) => before[i]!.dirty).map((m) => name(m.root));
  if (dirty.length && !stashChanges) throw new Error(`${dirty.join(", ")} has uncommitted changes. Stash them first.`);

  const done: { move: FolderMove; was: (typeof before)[number]; sha: string | null }[] = [];
  try {
    for (const [i, move] of moves.entries()) {
      const was = before[i]!;
      const label = was.branch ? folderStash(was.branch) : `rokura: project folder at ${was.commit.slice(0, 8)}`;
      const sha = was.dirty ? await stash(move.root, label) : null;
      done.push({ move, was, sha });
      if (sha && !was.branch) {
        report.warnings.push(
          `${name(move.root)}'s changes were made while showing a worktree, so they were kept in the stash list (git stash list).`,
        );
      }
      if ("branch" in move) await git(move.root, ["checkout", move.branch, "--"]);
      else await detachAt(move.root, move.detach);
    }
  } catch (err) {
    for (const { move, was, sha } of done.reverse()) {
      await (was.branch ? git(move.root, ["checkout", was.branch, "--"]) : detachAt(move.root, was.commit)).catch(
        () => undefined,
      );
      await restore(move.root, sha, "The project folder's changes", { warnings: [], conflicts: [] });
    }
    throw err;
  }
  // Back on a branch: whatever was stashed when the folder left it comes back.
  for (const move of moves) {
    if (!("branch" in move)) continue;
    const sha = await findStash(move.root, folderStash(move.branch));
    if (!sha) continue;
    if (await stashApply(move.root, sha)) await stashDrop(move.root, sha);
    else {
      await undoStashApply(move.root, sha, await headCommit(move.root));
      report.warnings.push(
        `${move.branch}'s stashed changes in ${name(move.root)} clash with it now, so they were kept in the stash list (git stash list).`,
      );
    }
  }
  return report;
}

function uniqueName(base: string, used: Set<string>): string {
  let n = base;
  for (let i = 2; used.has(n); i++) n = `${base}-${i}`;
  used.add(n);
  return n;
}

/**
 * Brings each worktree's base branch into it. A dirty worktree is stashed around the update. When the update conflicts
 * with the base, or the stashed work no longer fits on top of it, that worktree is put back exactly as it was and
 * `blocked` is set: the user can commit the work first (`commit`), after which the conflicts are left to resolve in place.
 */
export async function syncWorktrees(
  repos: WorktreeRepo[],
  strategy: Strategy,
  options: { commit: boolean } = { commit: false },
): Promise<Report & { updated: number; blocked: boolean }> {
  const report: Report & { updated: number; blocked: boolean } = {
    warnings: [],
    conflicts: [],
    updated: 0,
    blocked: false,
  };
  for (const r of repos) {
    if (!r.baseBranch || !(await branchExists(r.repoRoot, r.baseBranch))) continue;
    const { behind } = await aheadBehind(r.path, r.baseBranch, r.branch);
    if (behind === 0) continue;
    const dirty = (await changedFiles(r.path)).length > 0;
    if (dirty && options.commit) {
      await git(r.path, ["add", "--all"]);
      await git(r.path, ["commit", "-m", `Work in progress on ${r.branch}`]);
    }
    const sha =
      dirty && !options.commit ? await stash(r.path, `rokura: updating ${r.branch} from ${r.baseBranch}`) : null;
    const before = await headCommit(r.path);
    let conflicts: string[];
    try {
      conflicts = await integrate(r.path, r.baseBranch, strategy);
    } catch (err) {
      await restore(r.path, sha, "Your uncommitted work", report);
      throw err;
    }
    const where = `${name(r.repoRoot)} (${r.branch})`;
    if (conflicts.length && sha) {
      // Can't leave a merge half done on top of work that was stashed away; undo it and let the user commit first.
      await abortIntegration(r.path, strategy);
      await restore(r.path, sha, "Your uncommitted work", report);
      report.blocked = true;
      report.warnings.push(
        `${r.baseBranch} conflicts with ${where} in ${conflicts.join(", ")}. Nothing was changed. Commit your work first, then the conflicts can be resolved in place.`,
      );
      continue;
    }
    if (conflicts.length) {
      report.conflicts.push(...conflicts.map((f) => `${name(r.repoRoot)}/${f}`));
      continue;
    }
    if (sha && !(await stashApply(r.path, sha))) {
      // The update went in, but the uncommitted work clashes with it. Leaving conflict markers in files nobody
      // committed breaks the checkout with no merge to finish, so the update is undone and the work put back.
      const clashing = await unmergedFiles(r.path);
      await undoStashApply(r.path, sha, before);
      if (await stashApply(r.path, sha)) await stashDrop(r.path, sha);
      else {
        await undoStashApply(r.path, sha, before);
        report.warnings.push(
          "Your uncommitted work was kept in the stash list (git stash list); restore it from there.",
        );
      }
      report.blocked = true;
      report.warnings.push(
        `Your uncommitted changes${clashing.length ? ` to ${clashing.join(", ")}` : ""} in ${where} clash with what ${r.baseBranch} changed, so it wasn't updated. Commit them first, then the conflicts can be resolved in place.`,
      );
      continue;
    }
    if (sha) await stashDrop(r.path, sha);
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
    // The default branch is never deleted: `-d` would allow it whenever it matches its upstream, e.g. for a worktree an
    // older version of the app left holding it.
    if (options.deleteBranch && r.branch !== (await defaultBranch(r.repoRoot))) {
      // -d refuses a branch that isn't merged, which is what keeps unlanded commits from being lost.
      await git(r.repoRoot, ["branch", "-d", r.branch]).catch(() =>
        report.warnings.push(`Branch ${r.branch} in ${name(r.repoRoot)} was kept: it has commits that aren't merged.`),
      );
    }
  }
  return report;
}

export async function branchStatus(repos: WorktreeRepo[]): Promise<BranchStatus> {
  const status: BranchStatus = { dirty: 0, ahead: 0, behind: 0, missing: false, conflicts: 0, unfinished: false };
  for (const r of repos) {
    if (!existsSync(r.path)) {
      status.missing = true;
      continue;
    }
    status.dirty += (await changedFiles(r.path).catch(() => [])).length;
    const conflicts = await conflictSummary([r.path]);
    status.conflicts += conflicts.conflicts;
    status.unfinished ||= conflicts.unfinished;
    if (r.baseBranch) {
      const { ahead, behind } = await aheadBehind(r.path, r.baseBranch, r.branch);
      status.ahead += ahead;
      status.behind += behind;
    }
  }
  return status;
}

/** Conflicted files, and whether a merge or rebase waits to be finished, across checkouts. */
export async function conflictSummary(paths: string[]): Promise<Pick<BranchStatus, "conflicts" | "unfinished">> {
  const summary = { conflicts: 0, unfinished: false };
  for (const path of paths) {
    if (!existsSync(path)) continue;
    summary.conflicts += (await unmergedFiles(path)).length;
    summary.unfinished ||= (await integrationInProgress(path)) !== null;
  }
  return summary;
}

/**
 * Trades places: each repository's main checkout takes the worktree's branch, and the worktree takes the branch the
 * main checkout was on. Uncommitted work stays with its branch. It is its own inverse, so doing it again swaps back.
 * The base follows the branch too: the branch arriving in the worktree is based on the default branch, as it was in the
 * main checkout, rather than inheriting the base of the branch that left.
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
      const base = await defaultBranch(r.repoRoot);
      await swapRepo(r, main, r.branch, report);
      done.push({ was: r, now: { ...r, branch: main, baseBranch: base && base !== main ? base : null } });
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
