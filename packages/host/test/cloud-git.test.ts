import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, realpathSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {CloudSandbox} from '@n8n-loop/sandbox';

import {CloudGit} from '../src/cloud-git.ts';
import {porcelainNames} from '../src/thread-commit.ts';

const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {cwd, encoding: 'utf8'});

/** A "box" whose one repository is a local folder, with git run for real. */
function box(root: string): CloudSandbox {
  const gitRaw = async (cwd: string, args: readonly string[]) =>
    sh(cwd, ...args);

  return {
    mounts: [{path: root}],
    resolve: (p: string) => path.posix.join(root, p),
    git: {
      gitRaw,
      git: async (cwd: string, args: readonly string[]) =>
        (await gitRaw(cwd, args)).trim(),
    },
  } as unknown as CloudSandbox;
}

function repo(): string {
  const root = realpathSync(
    mkdtempSync(path.join(tmpdir(), 'rokura-cloud-git-')),
  );

  sh(root, 'init', '-q');
  sh(root, 'config', 'user.email', 't@t');
  sh(root, 'config', 'user.name', 't');
  sh(root, 'config', 'commit.gpgsign', 'false');

  for (const f of ['a.txt', 'old name.txt', 'plain.txt'])
    writeFileSync(path.join(root, f), `${f}\n`);
  sh(root, 'add', '.');
  sh(root, 'commit', '-qm', 'init');

  return root;
}

test('cloud changes are read like Local: unquoted names, renames by their new name, the first entry intact', async () => {
  const root = repo();
  // Unstaged, so its status line starts with a space a trimmed output would lose.
  writeFileSync(path.join(root, 'a.txt'), 'changed\n');
  writeFileSync(path.join(root, 'with space.txt'), 'x\n');
  writeFileSync(path.join(root, 'say "hi".txt'), 'x\n');
  writeFileSync(path.join(root, 'café.txt'), 'x\n');
  sh(root, 'mv', 'old name.txt', 'new name.txt');

  const files = [
    'a.txt',
    'with space.txt',
    'say "hi".txt',
    'café.txt',
    'new name.txt',
    'plain.txt',
  ];

  const state = await new CloudGit(box(root)).state(
    files.map(f => path.posix.join(root, f)),
  );

  assert.deepEqual(
    state.uncommittedPaths.map(p => path.posix.relative(root, p)).sort(),
    files.filter(f => f !== 'plain.txt').sort(),
  );
});

test('staging in the cloud reports names with spaces and quotes', async () => {
  const root = repo();
  writeFileSync(path.join(root, 'say "hi" there.txt'), 'x\n');
  const abs = path.posix.join(root, 'say "hi" there.txt');

  const {staged} = await new CloudGit(box(root)).stage([abs]);

  assert.deepEqual(staged, [abs]);
});

test('porcelain -z names: renames give both names', () => {
  assert.deepEqual(
    porcelainNames(' M a b.txt\0R  new.txt\0old.txt\0?? "q".txt\0'),
    ['a b.txt', 'new.txt', 'old.txt', '"q".txt'],
  );
});
