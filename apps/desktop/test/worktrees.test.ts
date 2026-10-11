import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { sandboxMounts, worktreeProblem } from "../src/main/artifacts.ts";
import { currentBranch, git, listWorktrees } from "../src/main/git.ts";
import {
  branchStatus,
  createWorktrees,
  existingBranchWorktrees,
  removeWorktrees,
  swapWorktrees,
  switchFolder,
  syncWorktrees,
} from "../src/main/worktrees.ts";

const sh = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

function repo() {
  const base = realpathSync(mkdtempSync(path.join(tmpdir(), "rokura-wt-")));
  const root = path.join(base, "app");
  execFileSync("git", ["init", "-q", "-b", "main", root]);
  sh(root, "config", "user.email", "t@t");
  sh(root, "config", "user.name", "t");
  writeFileSync(path.join(root, "a.txt"), "one\n");
  sh(root, "add", ".");
  sh(root, "commit", "-qm", "init");
  return { base, root, dir: (n: string) => path.join(base, "wt", n) };
}

const commit = (cwd: string, file: string, text: string, msg = file) => {
  writeFileSync(path.join(cwd, file), text);
  sh(cwd, "add", ".");
  sh(cwd, "commit", "-qm", msg);
};

test("a created worktree is a new branch checked out elsewhere, leaving the main checkout alone", async () => {
  const { root, dir } = repo();
  writeFileSync(path.join(root, "wip.txt"), "unsaved");
  const repos = await createWorktrees([root], dir("one"), "feat", undefined);
  assert.equal(repos[0]!.baseBranch, "main");
  assert.equal(await currentBranch(repos[0]!.path), "feat");
  assert.equal(await currentBranch(root), "main");
  assert.ok(existsSync(path.join(root, "wip.txt")), "the main checkout keeps its uncommitted file");
  assert.ok(!existsSync(path.join(repos[0]!.path, "wip.txt")));
  await assert.rejects(createWorktrees([root], dir("two"), "feat"), /already has a branch/);
  assert.ok(!existsSync(dir("two")), "a failed create leaves nothing behind");
});

test("syncing brings the base in, around uncommitted work", async () => {
  const { root, dir } = repo();
  const [r] = await createWorktrees([root], dir("s"), "feat");
  commit(r!.path, "mine.txt", "mine\n");
  commit(root, "theirs.txt", "theirs\n");
  writeFileSync(path.join(r!.path, "wip.txt"), "wip");
  assert.deepEqual(await branchStatus([r!]), {
    dirty: 1,
    ahead: 1,
    behind: 1,
    missing: false,
    conflicts: 0,
    unfinished: false,
  });

  const report = await syncWorktrees([r!], "merge");
  assert.equal(report.updated, 1);
  assert.ok(existsSync(path.join(r!.path, "theirs.txt")));
  assert.ok(existsSync(path.join(r!.path, "wip.txt")), "uncommitted work is put back");
  assert.equal(sh(root, "stash", "list"), "");
  assert.equal((await branchStatus([r!])).behind, 0);
  assert.equal((await syncWorktrees([r!], "merge")).updated, 0);
});

test("a conflict aborts when work is stashed, and is left to resolve when the worktree is clean", async () => {
  const { root, dir } = repo();
  const [r] = await createWorktrees([root], dir("c"), "feat");
  commit(r!.path, "a.txt", "mine\n");
  commit(root, "a.txt", "theirs\n");

  writeFileSync(path.join(r!.path, "wip.txt"), "wip");
  const dirty = await syncWorktrees([r!], "merge");
  assert.equal(dirty.conflicts.length, 0);
  assert.equal(dirty.warnings.length, 1);
  assert.equal(dirty.blocked, true);
  assert.equal(sh(r!.path, "status", "--porcelain"), "?? wip.txt", "back as it was, merge aborted");
  assert.equal(sh(root, "stash", "list"), "");

  execFileSync("rm", [path.join(r!.path, "wip.txt")]);
  const clean = await syncWorktrees([r!], "merge");
  assert.deepEqual(clean.conflicts, ["app/a.txt"]);
  assert.match(sh(r!.path, "status", "--porcelain"), /^UU a\.txt/m);
});

test("uncommitted work that clashes with the update leaves everything as it was, until the user commits first", async () => {
  const { root, dir } = repo();
  const [r] = await createWorktrees([root], dir("u"), "feat");
  commit(root, "a.txt", "theirs\n");
  const before = sh(r!.path, "rev-parse", "HEAD");
  // The branch itself merges cleanly; only the uncommitted edit, and an untracked file, are in the way.
  writeFileSync(path.join(r!.path, "a.txt"), "mine\n");
  writeFileSync(path.join(r!.path, "new.txt"), "new\n");

  const report = await syncWorktrees([r!], "merge");
  assert.equal(report.blocked, true);
  assert.equal(report.updated, 0);
  assert.match(report.warnings.join(" "), /a\.txt/);
  assert.equal(sh(r!.path, "rev-parse", "HEAD"), before, "the update is undone");
  assert.equal(sh(r!.path, "status", "--porcelain"), "M a.txt\n?? new.txt", "the work is back, untouched");
  assert.equal(sh(r!.path, "show", ":a.txt"), "one", "and not staged");
  assert.equal(sh(root, "stash", "list"), "", "the stash is dropped once the work is back");

  const committed = await syncWorktrees([r!], "merge", { commit: true });
  assert.deepEqual(committed.conflicts, ["app/a.txt"]);
  assert.match(sh(r!.path, "status", "--porcelain"), /^UU a\.txt/m);
});

test("removing keeps unmerged branches and refuses dirty worktrees without force", async () => {
  const { root, dir } = repo();
  const [r] = await createWorktrees([root], dir("r"), "feat");
  commit(r!.path, "x.txt", "x\n");
  writeFileSync(path.join(r!.path, "wip.txt"), "wip");
  await assert.rejects(removeWorktrees([r!], { deleteBranch: true, force: false }), /uncommitted/);
  assert.ok(existsSync(r!.path));

  const report = await removeWorktrees([r!], { deleteBranch: true, force: true });
  assert.ok(!existsSync(r!.path));
  assert.equal(report.warnings.length, 1, "the unmerged branch is kept and reported");
  assert.match(sh(root, "branch", "--list", "feat"), /feat/);

  const [m] = await createWorktrees([root], dir("m"), "merged");
  assert.deepEqual((await removeWorktrees([m!], { deleteBranch: true, force: false })).warnings, []);
  assert.equal(sh(root, "branch", "--list", "merged"), "");
});

test("a worktree whose folder was deleted can still be removed, and is reported as a problem", async () => {
  const { root, dir } = repo();
  const [r] = await createWorktrees([root], dir("g"), "feat");
  execFileSync("rm", ["-rf", r!.path]);
  assert.equal((await branchStatus([r!])).missing, true);
  const stored = { id: "w", origin: "created" as const, createdAt: 0, repos: [r!] };
  assert.match(worktreeProblem(stored, []) ?? "", /not found/);
  await removeWorktrees([r!], { deleteBranch: true, force: true });
  assert.ok(!(await listWorktrees(root)).some((w) => w.path === r!.path));
});

test("a thread in a worktree mounts the worktree's copy of each git folder, and shares the others", async () => {
  const { base, root, dir } = repo();
  execFileSync("mkdir", ["-p", path.join(root, "pkg")]);
  commit(root, "pkg/p.txt", "p\n");
  const [r] = await createWorktrees([root], dir("m"), "feat");
  const plain = path.join(base, "plain");
  execFileSync("mkdir", ["-p", plain]);
  const folder = (name: string, p: string) => ({ id: name, kind: "folder" as const, name, path: p });
  const stored = { id: "w", origin: "created" as const, createdAt: 0, repos: [r!] };
  const mounts = sandboxMounts(
    [folder("app", root), folder("pkg", path.join(root, "pkg")), folder("plain", plain)],
    stored,
  );
  assert.deepEqual(mounts, [
    { name: "app", path: r!.path },
    { name: "pkg", path: path.join(r!.path, "pkg") },
    { name: "plain", path: plain },
  ]);
  assert.equal(await git(r!.path, ["rev-parse", "--abbrev-ref", "HEAD"]).then((s) => s.trim()), "feat");
});

test("swapping trades the branches between the main checkout and the worktree, each keeping its own uncommitted work", async () => {
  const { root, dir } = repo();
  const [r] = await createWorktrees([root], dir("sw"), "test-worktree");
  commit(r!.path, "t.txt", "from the worktree branch\n");
  writeFileSync(path.join(root, "main-wip.txt"), "main work");
  writeFileSync(path.join(r!.path, "wt-wip.txt"), "worktree work");

  const swapped = await swapWorktrees([r!]);
  assert.equal(await currentBranch(root), "test-worktree", "the main checkout can now run the app on this branch");
  assert.equal(await currentBranch(r!.path), "main");
  assert.ok(existsSync(path.join(root, "t.txt")));
  assert.ok(existsSync(path.join(root, "wt-wip.txt")) && !existsSync(path.join(root, "main-wip.txt")));
  assert.ok(existsSync(path.join(r!.path, "main-wip.txt")) && !existsSync(path.join(r!.path, "wt-wip.txt")));
  assert.equal(sh(root, "stash", "list"), "");
  assert.equal(swapped.repos[0]!.branch, "main");
  assert.equal(swapped.repos[0]!.baseBranch, null, "a branch isn't its own base");

  const back = await swapWorktrees(swapped.repos);
  assert.equal(await currentBranch(root), "main");
  assert.equal(await currentBranch(r!.path), "test-worktree");
  assert.ok(existsSync(path.join(root, "main-wip.txt")) && existsSync(path.join(r!.path, "wt-wip.txt")));
  assert.equal(back.repos[0]!.branch, "test-worktree");
  assert.equal(back.repos[0]!.baseBranch, "main", "the branch coming back is based on the default branch again");
});

test("the project folder shows a worktree's commit without taking its branch, and its own changes wait for it", async () => {
  const { root, dir } = repo();
  sh(root, "branch", "other");
  const [r] = await createWorktrees([root], dir("show"), "feat");
  commit(r!.path, "f.txt", "from feat\n");
  writeFileSync(path.join(root, "wip.txt"), "main work");

  await assert.rejects(switchFolder([{ root, detach: "feat" }], false), /uncommitted changes/);
  assert.equal(await currentBranch(root), "main", "a refusal changes nothing");

  await switchFolder([{ root, detach: "feat" }], true);
  assert.equal(await currentBranch(root), null, "the folder is detached at the commit");
  assert.equal(sh(root, "rev-parse", "HEAD"), sh(r!.path, "rev-parse", "HEAD"));
  assert.equal(await currentBranch(r!.path), "feat", "the worktree keeps its branch");
  assert.ok(existsSync(path.join(root, "f.txt")) && !existsSync(path.join(root, "wip.txt")));

  await switchFolder([{ root, branch: "other" }], false);
  assert.equal(await currentBranch(root), "other");
  assert.ok(!existsSync(path.join(root, "wip.txt")), "main's changes stay stashed while the folder is elsewhere");

  await switchFolder([{ root, branch: "main" }], false);
  assert.equal(await currentBranch(root), "main");
  assert.ok(existsSync(path.join(root, "wip.txt")), "main's changes come back with it");
  assert.equal(sh(root, "stash", "list"), "");
});

test("a worktree opens on an existing local branch, or on a remote one through a new tracking branch", async () => {
  const { base, root, dir } = repo();
  sh(root, "branch", "feat");
  const [local] = await existingBranchWorktrees([root], dir("local"), "feat");
  assert.equal(await currentBranch(local!.path), "feat");
  assert.equal(local!.baseBranch, "main");

  // A clone whose origin has a branch it hasn't checked out locally.
  commit(root, "r.txt", "remote work\n");
  sh(root, "branch", "release");
  const clone = path.join(base, "clone");
  execFileSync("git", ["clone", "-q", root, clone]);
  const [remote] = await existingBranchWorktrees([clone], dir("remote"), "origin/release");
  assert.equal(await currentBranch(remote!.path), "release");
  assert.equal(sh(remote!.path, "rev-parse", "--abbrev-ref", "@{u}"), "origin/release");
  assert.ok(existsSync(path.join(remote!.path, "r.txt")));

  await assert.rejects(existingBranchWorktrees([clone], dir("again"), "origin/release"), /local release already/);
  await assert.rejects(existingBranchWorktrees([clone], dir("none"), "nope"), /no branch called nope/);
});

test("a new worktree can be cut from a remote branch", async () => {
  const { base, root, dir } = repo();
  commit(root, "r.txt", "remote work\n");
  sh(root, "branch", "release");
  const clone = path.join(base, "clone");
  execFileSync("git", ["clone", "-q", root, clone]);
  const [r] = await createWorktrees([clone], dir("cut"), "fix", "origin/release");
  assert.equal(await currentBranch(r!.path), "fix");
  assert.equal(r!.baseBranch, "origin/release");
  assert.ok(existsSync(path.join(r!.path, "r.txt")));
});

test("removing a worktree that holds the default branch keeps the branch", async () => {
  const { root, dir } = repo();
  sh(root, "checkout", "-q", "-b", "feat");
  const target = dir("def");
  sh(root, "worktree", "add", "-q", target, "main");
  await removeWorktrees([{ repoRoot: root, path: target, branch: "main", baseBranch: null, returnBranch: null }], {
    deleteBranch: true,
    force: false,
  });
  assert.equal(sh(root, "branch", "--list", "main"), "main");
});

test("a folder switch that fails puts the folder back as it was", async () => {
  const { root } = repo();
  writeFileSync(path.join(root, "wip.txt"), "main work");
  await assert.rejects(switchFolder([{ root, branch: "missing" }], true));
  assert.equal(await currentBranch(root), "main");
  assert.ok(existsSync(path.join(root, "wip.txt")));
  assert.equal(sh(root, "stash", "list"), "");
});

test("a swap that can't happen changes nothing", async () => {
  const { root, dir } = repo();
  const [r] = await createWorktrees([root], dir("sf"), "feat");
  sh(root, "checkout", "-q", "--detach");
  await assert.rejects(swapWorktrees([r!]), /detached HEAD/);
  assert.equal(await currentBranch(r!.path), "feat");

  sh(root, "checkout", "-q", "main");
  execFileSync("rm", ["-rf", r!.path]);
  await assert.rejects(swapWorktrees([r!]), /folder is missing/);
  assert.equal(await currentBranch(root), "main");
});
