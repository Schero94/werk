import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {stagedDiff} from '../src/handlers/commit-message-handlers.ts';

const run = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {cwd, stdio: 'pipe'});

function repo(root: string, name: string): string {
  const dir = join(root, name);
  mkdirSync(dir);
  run(dir, 'init', '-q');
  run(dir, 'config', 'user.email', 't@t');
  run(dir, 'config', 'user.name', 't');

  return dir;
}

test('stagedDiff reads only staged changes, with the stat and recent subjects', async () => {
  const root = mkdtempSync(join(tmpdir(), 'commit-msg-'));

  try {
    const a = repo(root, 'a');
    writeFileSync(join(a, 'one.txt'), 'one\n');
    run(a, 'add', '.');
    run(a, 'commit', '-q', '-m', 'feat: First');
    writeFileSync(join(a, 'one.txt'), 'one\nstaged line\n');
    run(a, 'add', '.');
    writeFileSync(join(a, 'one.txt'), 'one\nstaged line\nunstaged line\n');

    const {diff, subjects} = await stagedDiff([{name: 'a', path: a}]);

    assert.ok(diff.includes('one.txt | 1 +'), diff);
    assert.ok(diff.includes('+staged line'), diff);
    assert.ok(!diff.includes('unstaged line'), diff);
    assert.ok(!diff.includes('# a'), 'one folder needs no header');
    assert.deepEqual(subjects, ['feat: First']);
  } finally {
    rmSync(root, {recursive: true});
  }
});

test('stagedDiff names folders, skips clean repos and non-repos, and works before the first commit', async () => {
  const root = mkdtempSync(join(tmpdir(), 'commit-msg-'));

  try {
    const a = repo(root, 'a');
    const b = repo(root, 'b');
    const plain = join(root, 'plain');
    mkdirSync(plain);
    writeFileSync(join(a, 'new.txt'), 'hello\n');
    run(a, 'add', '.');

    const {diff, subjects} = await stagedDiff([
      {name: 'a', path: a},
      {name: 'b', path: b},
      {name: 'plain', path: plain},
    ]);

    assert.ok(diff.startsWith('# a\n'), diff);
    assert.ok(!diff.includes('# b'), diff);
    assert.deepEqual(subjects, []);

    const none = await stagedDiff([{name: 'b', path: b}]);
    assert.equal(none.diff, '');
  } finally {
    rmSync(root, {recursive: true});
  }
});

test('stagedDiff cuts a long diff and says how much is left out', async () => {
  const root = mkdtempSync(join(tmpdir(), 'commit-msg-'));

  try {
    const a = repo(root, 'a');
    writeFileSync(join(a, 'big.txt'), 'x'.repeat(500));
    run(a, 'add', '.');

    const {diff} = await stagedDiff([{name: 'a', path: a}], 100);

    assert.ok(diff.length < 200, String(diff.length));
    assert.match(diff, /\[cut: \d+ more characters\]$/);
  } finally {
    rmSync(root, {recursive: true});
  }
});
