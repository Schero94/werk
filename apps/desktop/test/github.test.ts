import assert from "node:assert/strict";
import { test } from "node:test";
import { repoFromRemote } from "../src/main/github.ts";
import { invokes } from "../src/shared/ipc.ts";

test("GitHub remotes are recognised in each of their forms", () => {
  assert.equal(repoFromRemote("git@github.com:cli/cli.git"), "cli/cli");
  assert.equal(repoFromRemote("https://github.com/cli/cli"), "cli/cli");
  assert.equal(repoFromRemote("https://github.com/cli/cli.git/"), "cli/cli");
  assert.equal(repoFromRemote("ssh://git@github.com/owner/some.repo.git"), "owner/some.repo");
  assert.equal(repoFromRemote("https://token@github.com/a/b.git"), "a/b");
  assert.equal(repoFromRemote("https://gitlab.com/a/b.git"), null);
  assert.equal(repoFromRemote("https://github.com.evil.com/a/b"), null);
});

test("pull request calls take only well-formed repositories and reviews", () => {
  const parse = (name: keyof typeof invokes, ...args: unknown[]) => invokes[name].args.parse(args);
  assert.doesNotThrow(() => parse("githubPull", "cli/cli", 12));
  assert.throws(() => parse("githubPull", "../etc/passwd", 12));
  assert.throws(() => parse("githubPull", "cli/cli/extra", 12));
  assert.throws(() => parse("githubPull", "cli/cli", 0));
  const review = { event: "APPROVE", body: "", commitId: "a".repeat(40), comments: [] };
  assert.doesNotThrow(() => parse("githubReview", "cli/cli", 1, review));
  assert.throws(() => parse("githubReview", "cli/cli", 1, { ...review, event: "MERGE" }));
  assert.throws(() => parse("githubReview", "cli/cli", 1, { ...review, commitId: "main" }));
});
