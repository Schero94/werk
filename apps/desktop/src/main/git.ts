import { execFile } from "node:child_process";
import { existsSync, realpathSync, rmSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { promisify } from "node:util";

const exec = promisify(execFile);

/** git in a folder, with failures carrying git's own message. `env` adds to the app's environment, e.g. GIT_INDEX_FILE. */
export async function git(cwd: string, args: string[], env?: Record<string, string>): Promise<string> {
  try {
    const { stdout } = await exec("git", args, {
      cwd,
      maxBuffer: 20 * 1024 * 1024,
      ...(env && { env: { ...process.env, ...env } }),
    });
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

/** A remote branch git knows about, as `origin/x`, from the last fetch. */
export const remoteBranchExists = (cwd: string, ref: string) =>
  ok(cwd, ["show-ref", "--verify", "--quiet", `refs/remotes/${ref}`]);

/** The local branch a remote one would get, and its remote: `origin/feat/x` is `feat/x` on `origin`; null when the
 * name starts with no remote this repository has. */
export async function splitRemoteBranch(cwd: string, ref: string): Promise<{ remote: string; branch: string } | null> {
  return splitRemoteRef(await remoteNames(cwd), ref);
}

export const remoteNames = async (cwd: string) =>
  (await git(cwd, ["remote"]).catch(() => "")).split("\n").filter(Boolean);

/** `splitRemoteBranch` with the remotes already read. */
export function splitRemoteRef(remotes: string[], ref: string): { remote: string; branch: string } | null {
  // The longest match first, as a remote's own name may have a slash in it.
  const remote = [...remotes].sort((a, b) => b.length - a.length).find((r) => ref.startsWith(`${r}/`));
  return remote ? { remote, branch: ref.slice(remote.length + 1) } : null;
}

/** Local and remote branches, the most recently committed to first, without the remotes' HEAD pointers. */
export async function allBranches(
  cwd: string,
): Promise<{ name: string; kind: "local" | "remote"; committedAt: number }[]> {
  const out = await git(cwd, [
    "for-each-ref",
    "--sort=-committerdate",
    "--format=%(refname)%09%(committerdate:unix)",
    "refs/heads",
    "refs/remotes",
  ]);
  const branches: { name: string; kind: "local" | "remote"; committedAt: number }[] = [];
  for (const line of out.split("\n")) {
    const [ref, time] = line.split("\t");
    if (!ref) continue;
    const local = ref.startsWith("refs/heads/");
    const name = ref.replace(/^refs\/(heads|remotes)\//, "");
    if (!local && name.endsWith("/HEAD")) continue;
    branches.push({ name, kind: local ? "local" : "remote", committedAt: Number(time) * 1000 });
  }
  return branches;
}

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

/**
 * Undoes a `stashApply` that conflicted: the checkout goes back to `commit` with nothing uncommitted, and the files the
 * stash had brought back untracked are removed. The stash itself still holds all of it.
 */
export async function undoStashApply(cwd: string, sha: string, commit: string): Promise<void> {
  await git(cwd, ["reset", "--hard", "-q", commit]);
  // A stash made with --include-untracked keeps those files in its third parent; only those are removed.
  const untracked = await git(cwd, ["ls-tree", "-r", "-z", "--name-only", `${sha}^3`]).catch(() => "");
  for (const file of untracked.split("\0").filter(Boolean)) rmSync(join(cwd, file), { force: true });
}

/** The commit checked out. */
export const headCommit = async (cwd: string) => (await git(cwd, ["rev-parse", "HEAD"])).trim();

/** Files left with conflicts, by a merge, rebase or stash apply. */
export async function unmergedFiles(cwd: string): Promise<string[]> {
  return (await git(cwd, ["diff", "--name-only", "--diff-filter=U"]).catch(() => "")).split("\n").filter(Boolean);
}

export async function stashDrop(cwd: string, sha: string): Promise<void> {
  const list = (await git(cwd, ["stash", "list", "--format=%H"])).split("\n");
  const index = list.indexOf(sha);
  if (index >= 0) await git(cwd, ["stash", "drop", `stash@{${index}}`]);
}

/** The newest stash whose message is `message`, as `stash` made it, or null. */
export async function findStash(cwd: string, message: string): Promise<string | null> {
  const list = await git(cwd, ["stash", "list", "--format=%H%x09%gs"]).catch(() => "");
  for (const line of list.split("\n")) {
    const [sha, subject] = line.split("\t");
    // git prefixes the message with where it was made: "On <branch>: <message>".
    if (sha && subject?.endsWith(`: ${message}`)) return sha;
  }
  return null;
}

/** Local branches, the most recently committed to first. */
export async function localBranches(cwd: string, limit: number): Promise<string[]> {
  const out = await git(cwd, [
    "for-each-ref",
    "--sort=-committerdate",
    `--count=${limit}`,
    "--format=%(refname:short)",
    "refs/heads",
  ]);
  return out.split("\n").filter(Boolean);
}

/** Checks out `ref`'s commit without its branch, which may stay checked out in a worktree. */
export async function detachAt(cwd: string, ref: string): Promise<void> {
  await git(cwd, ["checkout", "--detach", ref, "--"]);
}

/** Checks out a branch, or detaches HEAD at the current commit when `branch` is null. */
export async function checkout(cwd: string, branch: string | null): Promise<void> {
  await git(cwd, branch ? ["checkout", branch] : ["checkout", "--detach"]);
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
    const files = await unmergedFiles(cwd);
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

/** A git-internal path for this checkout (worktrees have their own), made absolute. */
async function gitPath(cwd: string, name: string): Promise<string> {
  const p = (await git(cwd, ["rev-parse", "--git-path", name])).trim();
  return isAbsolute(p) ? p : join(cwd, p);
}

/** The merge or rebase waiting to be finished in a checkout, if any. */
export async function integrationInProgress(cwd: string): Promise<Strategy | null> {
  try {
    if (existsSync(await gitPath(cwd, "rebase-merge")) || existsSync(await gitPath(cwd, "rebase-apply"))) {
      return "rebase";
    }
    return existsSync(await gitPath(cwd, "MERGE_HEAD")) ? "merge" : null;
  } catch {
    return null;
  }
}

/**
 * Finishes a merge (commits it with git's message) or continues a rebase. A rebase can stop again on the next
 * commit's conflicts, which isn't a failure: they show up as conflicted files.
 */
export async function continueIntegration(cwd: string, strategy: Strategy): Promise<void> {
  if (strategy === "merge") {
    await git(cwd, ["commit", "--no-edit"]);
    return;
  }
  try {
    // No editor to open: keep each commit's message as it is.
    await git(cwd, ["-c", "core.editor=true", "rebase", "--continue"]);
  } catch (err) {
    if ((await unmergedFiles(cwd)).length === 0) throw err;
  }
}

/**
 * The conflicted files and which side deleted each, if one did. Porcelain's two letters are ours then theirs; in a
 * rebase "ours" is the branch being rebased onto, so from the user's side the two swap.
 */
export async function conflictedFiles(
  cwd: string,
  strategy: Strategy | null,
): Promise<{ path: string; deletedBy: "mine" | "theirs" | "both" | null }[]> {
  const out = await git(cwd, ["status", "--porcelain=v1", "-z", "--untracked-files=no"]).catch(() => "");
  const files: { path: string; deletedBy: "mine" | "theirs" | "both" | null }[] = [];
  const entries = out.split("\0");
  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const code = entry.slice(0, 2);
    // Renames carry their old path as the next entry.
    if (code[0] === "R" || code[0] === "C") i++;
    if (!["DD", "AU", "UD", "UA", "DU", "AA", "UU"].includes(code)) continue;
    const ours = code[0] === "D";
    const theirs = code[1] === "D";
    const [mine, other] = strategy === "rebase" ? [theirs, ours] : [ours, theirs];
    files.push({
      path: entry.slice(3),
      deletedBy: mine && other ? "both" : mine ? "mine" : other ? "theirs" : null,
    });
  }
  return files;
}

/** Resolves a conflicted file to one side's whole version, mine or theirs (see `conflictedFiles`), and stages it. */
export async function resolveToSide(
  cwd: string,
  path: string,
  side: "mine" | "theirs",
  strategy: Strategy | null,
): Promise<void> {
  const flag = (side === "mine") === (strategy !== "rebase") ? "--ours" : "--theirs";
  if (await ok(cwd, ["checkout", flag, "--", path])) await git(cwd, ["add", "--", path]);
  // That side has no version of the file: it deleted it.
  else await git(cwd, ["rm", "-q", "--", path]);
}
