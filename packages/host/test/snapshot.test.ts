import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {restoreSnapshot, snapshotThread} from '../src/index.ts';

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {encoding: 'utf8'}).trim();

function repo(): string {
  const dir = mkdtempSync(join(tmpdir(), 'rokura-snap-'));
  git(dir, 'init', '--quiet', '-b', 'main');
  git(dir, 'config', 'user.email', 't@t');
  git(dir, 'config', 'user.name', 't');
  writeFileSync(join(dir, 'a.txt'), 'one\n');
  writeFileSync(join(dir, '.gitignore'), 'build/\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '--quiet', '-m', 'init');

  return dir;
}

test('a snapshot keeps uncommitted work without touching the branch, index or files', async () => {
  const dir = repo();
  const head = git(dir, 'rev-parse', 'HEAD');
  writeFileSync(join(dir, 'a.txt'), 'two\n');
  writeFileSync(join(dir, 'new.txt'), 'untracked\n');
  writeFileSync(join(dir, '.env'), 'SECRET=1\n');
  execFileSync('mkdir', ['-p', join(dir, 'build')]);
  writeFileSync(join(dir, 'build', 'out.js'), 'ignored\n');
  const status = git(dir, 'status', '--porcelain');

  const result = await snapshotThread({dir, threadId: 't1'});

  assert.equal(result.status, 'saved');
  assert.equal(git(dir, 'rev-parse', 'HEAD'), head);
  assert.equal(git(dir, 'status', '--porcelain'), status);
  assert.equal(git(dir, 'show', 'refs/rokura/t1:a.txt'), 'two');
  assert.equal(git(dir, 'show', 'refs/rokura/t1:new.txt'), 'untracked');
  assert.throws(() => git(dir, 'show', 'refs/rokura/t1:.env'));
  assert.throws(() => git(dir, 'show', 'refs/rokura/t1:build/out.js'));
  assert.equal(git(dir, 'rev-parse', 'refs/rokura/t1^1'), head);

  assert.equal(
    (await snapshotThread({dir, threadId: 't1'})).status,
    'unchanged',
  );
});

test('restoring puts the snapshot back as uncommitted changes on its base', async () => {
  const dir = repo();
  writeFileSync(join(dir, 'a.txt'), 'changed\n');
  writeFileSync(join(dir, 'b.txt'), 'added\n');
  await snapshotThread({dir, threadId: 't2'});

  const target = join(mkdtempSync(join(tmpdir(), 'rokura-restore-')), 'wt');
  const {base} = await restoreSnapshot(dir, 't2', target);

  assert.equal(git(target, 'rev-parse', 'HEAD'), base);
  assert.equal(readFileSync(join(target, 'a.txt'), 'utf8'), 'changed\n');
  assert.equal(readFileSync(join(target, 'b.txt'), 'utf8'), 'added\n');
  assert.match(git(target, 'status', '--porcelain'), /M a\.txt/);
  git(dir, 'worktree', 'remove', '--force', target);
  assert.ok(!existsSync(target));
});

test('snapshots are skipped outside a repository and over the size cap', async () => {
  const plain = mkdtempSync(join(tmpdir(), 'rokura-plain-'));
  assert.equal(
    (await snapshotThread({dir: plain, threadId: 't'})).status,
    'skipped',
  );

  const dir = repo();
  writeFileSync(join(dir, 'big.bin'), Buffer.alloc(2048));
  const result = await snapshotThread({dir, threadId: 't3', maxBytes: 1024});
  assert.equal(result.status, 'skipped');
  rmSync(plain, {recursive: true, force: true});
});
