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
  landWorktrees,
  removeWorktrees,
  swapWorktrees,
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
  assert.deepEqual(await branchStatus([r!]), { dirty: 1, ahead: 1, behind: 1, missing: false });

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
  assert.equal(sh(r!.path, "status", "--porcelain"), "?? wip.txt", "back as it was, merge aborted");
  assert.equal(sh(root, "stash", "list"), "");

  execFileSync("rm", [path.join(r!.path, "wip.txt")]);
  const clean = await syncWorktrees([r!], "merge");
  assert.deepEqual(clean.conflicts, ["app/a.txt"]);
  assert.match(sh(r!.path, "status", "--porcelain"), /^UU a\.txt/m);
});

test("landing fast-forwards the base wherever it is checked out, and refuses uncommitted work", async () => {
  const { root, dir } = repo();
  const [r] = await createWorktrees([root], dir("l"), "feat");
  commit(r!.path, "x.txt", "x\n");
  writeFileSync(path.join(r!.path, "wip.txt"), "wip");
  await assert.rejects(landWorktrees([r!], "merge"), /Commit them first/);
  execFileSync("rm", [path.join(r!.path, "wip.txt")]);

  // main is checked out in the main checkout: advanced there.
  const landed = await landWorktrees([r!], "merge");
  assert.equal(landed.landed, 1);
  assert.ok(existsSync(path.join(root, "x.txt")));

  // When the base isn't checked out anywhere, its ref is moved.
  sh(root, "checkout", "-q", "--detach");
  commit(r!.path, "y.txt", "y\n");
  assert.equal((await landWorktrees([r!], "merge")).landed, 1);
  assert.equal(sh(root, "rev-parse", "main"), sh(r!.path, "rev-parse", "HEAD"));
});

test("landing updates a behind branch first, and stops at conflicts", async () => {
  const { root, dir } = repo();
  const [r] = await createWorktrees([root], dir("b"), "feat");
  commit(r!.path, "mine.txt", "mine\n");
  commit(root, "theirs.txt", "theirs\n");
  assert.equal((await landWorktrees([r!], "merge")).landed, 1);
  assert.ok(existsSync(path.join(root, "mine.txt")) && existsSync(path.join(root, "theirs.txt")));

  const [c] = await createWorktrees([root], dir("b2"), "feat2");
  commit(c!.path, "a.txt", "mine\n");
  commit(root, "a.txt", "theirs\n");
  const stopped = await landWorktrees([c!], "merge");
  assert.equal(stopped.landed, 0);
  assert.deepEqual(stopped.conflicts, ["app/a.txt"]);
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
