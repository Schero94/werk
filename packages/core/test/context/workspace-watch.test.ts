import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, realpathSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {LocalSandbox} from '@n8n-loop/sandbox';

import {workspaceWatch} from '../../src/intelligence/context/workspace-watch.ts';

const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {cwd, encoding: 'utf8'});

// git trusts a folder's cached listing only once its timestamp is older than the index's, so wait a little over the
// filesystem's one-second resolution after saving the cache.
const settle = () => new Promise(r => setTimeout(r, 1100));

test("the turn note lists what changed with git's untracked cache on, at a repository's top and in a subfolder", async () => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), 'rokura-ww-')));
  sh(root, 'init', '-q', '-b', 'main');
  mkdirSync(path.join(root, 'pkg/src'), {recursive: true});
  writeFileSync(path.join(root, 'a.txt'), 'a\n');
  writeFileSync(path.join(root, 'pkg/src/b.ts'), 'b\n');
  writeFileSync(path.join(root, '.gitignore'), '*.log\n');
  sh(root, 'add', '.');
  sh(root, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'i');

  const sandbox = new LocalSandbox({
    mounts: [
      {name: 'repo', path: root},
      {name: 'pkg', path: path.join(root, 'pkg')},
    ],
    isolation: 'none',
  });

  const watch = workspaceWatch(sandbox);
  // The app's own status saves the cache; the watcher only reads it.
  const save = () =>
    sh(
      root,
      '-c',
      'core.untrackedCache=true',
      '-c',
      'status.showUntrackedFiles=all',
      'status',
      '--porcelain',
    );

  save();
  await settle();
  save();
  await watch.snapshot();

  mkdirSync(path.join(root, 'pkg/src/deep/er'), {recursive: true});
  writeFileSync(path.join(root, 'pkg/src/deep/er/new.ts'), 'n\n');
  writeFileSync(path.join(root, 'top.txt'), 't\n');
  writeFileSync(path.join(root, 'pkg/src/noise.log'), 'ignored\n');
  writeFileSync(path.join(root, 'pkg/src/b.ts'), 'b2\n');

  const note = await watch.source.check({moment: 'turn'} as never);
  const lines = (note as {text: string}).text.split('\n').slice(1).sort();
  assert.deepEqual(lines, [
    '- pkg/src/b.ts (modified)',
    '- pkg/src/deep/er/new.ts (new)',
    '- repo/pkg/src/b.ts (modified)',
    '- repo/pkg/src/deep/er/new.ts (new)',
    '- repo/top.txt (new)',
  ]);
});
