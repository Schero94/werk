import assert from "node:assert/strict";
import { test } from "node:test";
import { commandSucceeded, lastProgram } from "../../src/tools/run-command.ts";

test("lastProgram finds the program of the last simple command", () => {
  assert.equal(lastProgram("cmp a b"), "cmp");
  assert.equal(lastProgram("head -c 600 a; echo ---; cmp a b"), "cmp");
  assert.equal(lastProgram("cat f | grep x"), "grep");
  assert.equal(lastProgram("make && /usr/bin/diff a b"), "diff");
  assert.equal(lastProgram("LC_ALL=C grep -q x f"), "grep");
  assert.equal(lastProgram("grep 'a;b|c' f"), "grep");
  assert.equal(lastProgram('cmp a b; echo "x; grep"'), "echo");
  assert.equal(lastProgram("diff a b\npnpm test"), "pnpm");
  assert.equal(lastProgram("! grep x f"), null);
  assert.equal(lastProgram("(cd x && make)"), null);
});

test("exit 1 is a success only for programs that answer with it", () => {
  assert.equal(commandSucceeded("pnpm build", 0), true);
  assert.equal(commandSucceeded("head a; cmp a b", 1), true);
  assert.equal(commandSucceeded("grep -rn foo src", 1), true);
  assert.equal(commandSucceeded("[ -f x ]", 1), true);
  assert.equal(commandSucceeded("grep -rn foo missing-dir", 2), false);
  assert.equal(commandSucceeded("pnpm test", 1), false);
  assert.equal(commandSucceeded("cmp a b; pnpm test", 1), false);
  assert.equal(commandSucceeded("cmp a b", null), false);
});
