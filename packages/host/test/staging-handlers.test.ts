import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {createHost} from '../src/index.ts';
import {testEnv} from './host-env.ts';

const sh = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();

/** A project over a repository holding a.txt and b.txt, with one thread. */
function setup() {
  const base = mkdtempSync(join(tmpdir(), 'rokura-staging-'));
  const app = join(base, 'app');
  mkdirSync(app);
  sh(app, 'init', '-q', '-b', 'main');
  sh(app, 'config', 'user.email', 't@t');
  sh(app, 'config', 'user.name', 't');
  writeFileSync(join(app, 'a.txt'), 'one\ntwo\n');
  writeFileSync(join(app, 'b.txt'), 'b\n');
  sh(app, 'add', '.');
  sh(app, 'commit', '-qm', 'init');

  const host = createHost({
    env: testEnv(join(base, 'data')),
    loadCatalog: false,
  });

  const {store} = host.context;
  const project = store.createProject({
    name: 'app',
    sources: [{kind: 'folder', path: app}],
  });

  const thread = store.createThread(project.id, 't');
  store.setActive(project.id, thread.id);

  return {host, app, id: thread.id, projectId: project.id};
}

test('stagePaths stages a changed file and a new one, and a deletion', async () => {
  const {host, app, id} = setup();
  writeFileSync(join(app, 'a.txt'), 'one\ntwo\nthree\n');
  writeFileSync(join(app, 'new.txt'), 'n\n');
  sh(app, 'rm', '-q', '--cached', 'b.txt');
  const paths = ['a.txt', 'new.txt', 'b.txt'];

  await host.handlers.stagePaths(id, ['a.txt', 'new.txt']);
  const staged = await host.handlers.getStagedChanges(id, paths);

  assert.deepEqual(
    staged.map(s => [s.path, s.status, s.partial, s.lines]),
    [
      ['a.txt', 'modified', false, {additions: 1, deletions: 0}],
      ['b.txt', 'deleted', false, {additions: 0, deletions: 1}],
      ['new.txt', 'new', false, {additions: 1, deletions: 0}],
    ],
  );

  await host.dispose(0);
});

test('a partly staged file is listed as partial, and unstagePaths takes it out of the index only', async () => {
  const {host, app, id} = setup();
  writeFileSync(join(app, 'a.txt'), 'one\ntwo\nthree\n');
  await host.handlers.stagePaths(id, ['a.txt']);
  writeFileSync(join(app, 'a.txt'), 'one\ntwo\nthree\nfour\n');

  const staged = await host.handlers.getStagedChanges(id, ['a.txt']);
  assert.deepEqual(
    staged.map(s => [s.path, s.partial]),
    [['a.txt', true]],
  );

  await host.handlers.unstagePaths(id, ['a.txt']);
  assert.deepEqual(await host.handlers.getStagedChanges(id, ['a.txt']), []);
  assert.match(sh(app, 'status', '--porcelain'), /^M a\.txt$/);

  await host.dispose(0);
});

test('getFileDiff with a stage shows what is staged and what is not, as git diff --cached and git diff do', async () => {
  const {host, app, id} = setup();
  writeFileSync(join(app, 'a.txt'), 'one\ntwo\nthree\n');
  await host.handlers.stagePaths(id, ['a.txt']);
  writeFileSync(join(app, 'a.txt'), 'one\ntwo\nthree\nfour\n');
  sh(app, 'rm', '-q', 'b.txt');
  writeFileSync(join(app, 'new.txt'), 'n\n');

  const diff = async (path: string, stage?: 'staged' | 'unstaged') => {
    const d = await host.handlers.getFileDiff(id, path, stage);

    return [d.original, d.modified, d.additions, d.deletions];
  };

  assert.deepEqual(await diff('a.txt', 'staged'), [
    'one\ntwo\n',
    'one\ntwo\nthree\n',
    1,
    0,
  ]);

  assert.deepEqual(await diff('a.txt', 'unstaged'), [
    'one\ntwo\nthree\n',
    'one\ntwo\nthree\nfour\n',
    1,
    0,
  ]);

  // Without one, it's the whole change since HEAD.
  assert.deepEqual(await diff('a.txt'), [
    'one\ntwo\n',
    'one\ntwo\nthree\nfour\n',
    2,
    0,
  ]);

  assert.deepEqual(await diff('b.txt', 'staged'), ['b\n', '', 0, 1]);
  assert.deepEqual(await diff('new.txt', 'unstaged'), ['', 'n\n', 1, 0]);
  writeFileSync(join(app, 'bin.dat'), Buffer.from([0, 1, 10]));
  assert.equal(
    (await host.handlers.getFileDiff(id, 'bin.dat', 'unstaged')).binary,
    true,
  );

  assert.equal(
    (await host.handlers.getFileDiff(id, 'a.txt')).binary,
    undefined,
  );

  await assert.rejects(
    async () => host.handlers.getFileDiff(id, '../outside.txt', 'staged'),
    /outside the project/,
  );

  await host.dispose(0);
});

test('commitStaged commits exactly what is staged and leaves the rest', async () => {
  const {host, app, id} = setup();
  writeFileSync(join(app, 'a.txt'), 'changed\n');
  writeFileSync(join(app, 'b.txt'), 'changed\n');
  await host.handlers.stagePaths(id, ['a.txt']);

  await host.handlers.commitStaged(id, 'only a');

  assert.equal(sh(app, 'log', '-1', '--format=%s'), 'only a');
  assert.equal(sh(app, 'show', '--name-only', '--format=', 'HEAD'), 'a.txt');
  assert.match(sh(app, 'status', '--porcelain'), /^M b\.txt$/);
  assert.deepEqual(await host.handlers.getStagedChanges(id, []), []);

  await host.dispose(0);
});

test('commitStaged fails when nothing is staged, and stagePaths ignores paths outside the project', async () => {
  const {host, app, id} = setup();
  writeFileSync(join(app, 'a.txt'), 'changed\n');

  await assert.rejects(
    async () => host.handlers.commitStaged(id, 'nothing'),
    /Nothing is staged/,
  );

  await host.handlers.stagePaths(id, ['../outside.txt']);
  assert.deepEqual(await host.handlers.getStagedChanges(id, []), []);

  await host.dispose(0);
});

test('getUnstagedChanges shows a file added with intent-to-add as new', async () => {
  const {host, app, id} = setup();
  writeFileSync(join(app, 'intent.txt'), 'i\n');
  sh(app, 'add', '-N', 'intent.txt');

  const unstaged = await host.handlers.getUnstagedChanges(id, []);

  assert.deepEqual(
    unstaged.map(s => [s.path, s.status]),
    [['intent.txt', 'new']],
  );

  await host.dispose(0);
});

test('getUnstagedChanges lists edited, deleted and untracked files but not staged or gitignored ones', async () => {
  const {host, app, id} = setup();
  writeFileSync(join(app, '.gitignore'), 'ignored.txt\n');
  writeFileSync(join(app, 'ignored.txt'), 'i\n');
  writeFileSync(join(app, 'a.txt'), 'changed\n');
  rmSync(join(app, 'b.txt'));
  writeFileSync(join(app, 'staged.txt'), 's\n');
  sh(app, 'add', 'staged.txt');
  mkdirSync(join(app, 'dir'));
  writeFileSync(join(app, 'dir', 'new.txt'), 'n\n');
  writeFileSync(join(app, 'dir', 'no-end.txt'), 'x\ny');
  writeFileSync(join(app, 'dir', 'bin.dat'), Buffer.from([0, 1, 10]));

  const unstaged = await host.handlers.getUnstagedChanges(id, []);
  const lines = (additions: number, deletions: number) => ({
    additions,
    deletions,
  });

  assert.deepEqual(unstaged.map(s => [s.path, s.status, s.lines]).sort(), [
    ['.gitignore', 'new', lines(1, 0)],
    ['a.txt', 'modified', lines(1, 2)],
    ['b.txt', 'deleted', lines(0, 1)],
    ['dir/bin.dat', 'new', null],
    ['dir/new.txt', 'new', lines(1, 0)],
    ['dir/no-end.txt', 'new', lines(2, 0)],
  ]);

  // The thread changed none of them, and they can still be discarded.
  await host.handlers.discardChanges(
    id,
    unstaged.map(s => s.path).filter(p => p !== '.gitignore'),
  );

  assert.deepEqual(
    (await host.handlers.getUnstagedChanges(id, [])).map(s => s.path),
    ['.gitignore'],
  );

  await host.dispose(0);
});

test('before a thread starts, its checkout can be listed, staged, diffed, committed and discarded', async () => {
  const {host, app, projectId} = setup();
  const at = {projectId, worktreeId: null};
  writeFileSync(join(app, 'a.txt'), 'changed\n');
  writeFileSync(join(app, 'b.txt'), 'changed\n');

  const unstaged = await host.handlers.getUnstagedChanges(at, []);
  assert.deepEqual(unstaged.map(s => s.path).sort(), ['a.txt', 'b.txt']);

  await host.handlers.stagePaths(at, ['a.txt']);
  const staged = await host.handlers.getStagedChanges(at, []);
  assert.deepEqual(
    staged.map(s => s.path),
    ['a.txt'],
  );

  assert.equal(
    (await host.handlers.getFileDiff(at, 'a.txt', 'staged')).modified,
    'changed\n',
  );

  // Only a thread has changes of its own to show without a stage.
  await assert.rejects(
    async () => host.handlers.getFileDiff(at, 'a.txt'),
    /needs a stage/,
  );

  await host.handlers.commitStaged(at, 'no thread yet');
  assert.equal(sh(app, 'log', '-1', '--format=%s'), 'no thread yet');
  assert.equal((await host.handlers.getBranchLog(at))?.branch, 'main');

  assert.deepEqual(await host.handlers.discardChanges(at, ['b.txt']), []);
  assert.equal(sh(app, 'status', '--porcelain'), '');

  await assert.rejects(
    async () =>
      host.handlers.getStagedChanges({projectId: 'nope', worktreeId: null}, []),
    /Project not found/,
  );

  await host.dispose(0);
});
