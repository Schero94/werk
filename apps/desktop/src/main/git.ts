import { execFile } from "node:child_process";
import { realpathSync } from "node:fs";
import { promisify } from "node:util";

const exec = promisify(execFile);

/** git in a folder, with failures carrying git's own message. */
export async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await exec("git", args, { cwd, maxBuffer: 20 * 1024 * 1024 });
    return stdout;
  } catch (err) {
    const e = err as { stderr?: string; stdout?: string; code?: number | string; signal?: string };
    // Some git failures print nothing, so say which command failed and how rather than repeating Node's own wording.
    const how = e.signal ? `was stopped by ${e.signal}` : `failed (exit ${e.code ?? "unknown"})`;
    throw new Error(
      e.stderr?.trim() || e.stdout?.trim() || `git ${args.slice(0, 2).join(" ")} ${how} without saying why.`,
    );
  }
}

const ok = (cwd: string, args: string[]) =>
  git(cwd, args).then(
    () => true,
    () => false,
  );

export const isRepo = (root: string) => ok(root, ["rev-parse", "--is-inside-work-tree"]);

export const hasUpstream = (root: string) => ok(root, ["rev-parse", "--abbrev-ref", "@{u}"]);

/** The top of the repository a folder is in, as a real path, or null outside git. */
export async function repoRoot(dir: string): Promise<string | null> {
  try {
    return realpathSync((await git(dir, ["rev-parse", "--show-toplevel"])).trim());
  } catch {
    return null;
  }
}

/** The branch checked out, or null when HEAD is detached or the repository has no commits. */
export async function currentBranch(cwd: string): Promise<string | null> {
  try {
    return (await git(cwd, ["symbolic-ref", "--short", "-q", "HEAD"])).trim() || null;
  } catch {
    return null;
  }
}

export const branchExists = (cwd: string, branch: string) =>
  ok(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);

/** `main` or whatever the remote calls its default, else `main` or `master` if there is one, else null. */
export async function defaultBranch(cwd: string): Promise<string | null> {
  try {
    const ref = (await git(cwd, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"])).trim();
    const name = ref.replace(/^origin\//, "");
    if (name && (await branchExists(cwd, name))) return name;
  } catch {
    // No remote default; look for the usual names.
  }
  for (const name of ["main", "master"]) if (await branchExists(cwd, name)) return name;
  return null;
}

/** The branch checked out before the current one, from the reflog, if it still exists. */
export async function previousBranch(cwd: string): Promise<string | null> {
  try {
    const name = (await git(cwd, ["rev-parse", "--abbrev-ref", "@{-1}"])).trim();
    return name && name !== "HEAD" && (await branchExists(cwd, name)) ? name : null;
  } catch {
    return null;
  }
}

/** Files with uncommitted changes, untracked ones included. */
export async function changedFiles(cwd: string): Promise<string[]> {
  const out = await git(cwd, ["status", "--porcelain", "--untracked-files=all"]);
  return out.split("\n").filter((l) => l.trim());
}

/** Commits on `branch` that `base` lacks (`ahead`), and the other way round (`behind`). */
export async function aheadBehind(
  cwd: string,
  base: string,
  branch: string,
): Promise<{ ahead: number; behind: number }> {
  try {
    const [behind, ahead] = (await git(cwd, ["rev-list", "--left-right", "--count", `${base}...${branch}`]))
      .trim()
      .split(/\s+/)
      .map(Number);
    return { ahead: ahead || 0, behind: behind || 0 };
  } catch {
    return { ahead: 0, behind: 0 };
  }
}

const stashTip = async (cwd: string) =>
  (await git(cwd, ["rev-parse", "-q", "--verify", "refs/stash"]).catch(() => "")).trim();

/**
 * Stashes every change, untracked files included, and returns the stash's commit, or null when there was nothing.
 * Stashes are shared by a repository's worktrees, so the commit is how it is found again.
 */
export async function stash(cwd: string, message: string): Promise<string | null> {
  const before = await stashTip(cwd);
  try {
    await git(cwd, ["stash", "push", "--include-untracked", "-m", message]);
  } catch {
    // Another git process, such as an editor refreshing its status, can hold the index for a moment.
    await new Promise((resolve) => setTimeout(resolve, 400));
    await git(cwd, ["stash", "push", "--include-untracked", "-m", message]);
  }
  const after = await stashTip(cwd);
  return after && after !== before ? after : null;
}

/** Applies a stash made by `stash`; false when it conflicts, in which case the stash is kept either way. */
export const stashApply = (cwd: string, sha: string) => ok(cwd, ["stash", "apply", sha]);

export async function stashDrop(cwd: string, sha: string): Promise<void> {
  const list = (await git(cwd, ["stash", "list", "--format=%H"])).split("\n");
  const index = list.indexOf(sha);
  if (index >= 0) await git(cwd, ["stash", "drop", `stash@{${index}}`]);
}

/** Checks out a branch, or detaches HEAD at the current commit when `branch` is null. */
export async function checkout(cwd: string, branch: string | null): Promise<void> {
  await git(cwd, branch ? ["checkout", branch] : ["checkout", "--detach"]);
}

/** A worktree at `path` on `branch`: a new one cut from `from` when given, else an existing one. */
export async function addWorktree(cwd: string, path: string, branch: string, from?: string): Promise<void> {
  await git(cwd, from ? ["worktree", "add", "-b", branch, path, from] : ["worktree", "add", path, branch]);
}

/** Removes a worktree whatever it holds, or just forgets one whose folder is already gone. */
export async function removeWorktree(cwd: string, path: string): Promise<void> {
  try {
    await git(cwd, ["worktree", "remove", "--force", path]);
  } catch (err) {
    await git(cwd, ["worktree", "prune"]);
    if ((await listWorktrees(cwd)).some((w) => w.path === path)) throw err;
  }
}

/** Every checkout of the repository: the main one and its worktrees. */
export async function listWorktrees(cwd: string): Promise<{ path: string; branch: string | null }[]> {
  const out = await git(cwd, ["worktree", "list", "--porcelain"]);
  return out
    .split("\n\n")
    .filter((b) => b.trim())
    .map((block) => {
      const lines = block.split("\n");
      const path = lines.find((l) => l.startsWith("worktree "))?.slice(9) ?? "";
      const ref = lines.find((l) => l.startsWith("branch "))?.slice(7);
      return { path: safeReal(path), branch: ref?.replace(/^refs\/heads\//, "") ?? null };
    });
}

function safeReal(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export type Strategy = "merge" | "rebase";

/**
 * Brings `ref` into the branch checked out in `cwd`. Returns the conflicting files, with the merge or rebase left
 * in progress for them to be resolved; empty when it went through.
 */
export async function integrate(cwd: string, ref: string, strategy: Strategy): Promise<string[]> {
  try {
    await git(cwd, strategy === "rebase" ? ["rebase", ref] : ["merge", "--no-edit", ref]);
    return [];
  } catch (err) {
    const files = (await git(cwd, ["diff", "--name-only", "--diff-filter=U"]).catch(() => ""))
      .split("\n")
      .filter(Boolean);
    if (files.length === 0) {
      await abortIntegration(cwd, strategy);
      throw err;
    }
    return files;
  }
}

export async function abortIntegration(cwd: string, strategy: Strategy): Promise<void> {
  await git(cwd, [strategy === "rebase" ? "rebase" : "merge", "--abort"]).catch(() => undefined);
}
