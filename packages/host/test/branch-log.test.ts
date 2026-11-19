import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {createHost} from '../src/index.ts';
import {testEnv} from './host-env.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
  }).trim();

/** A checkout with a bare `origin` remote (so push/pull have somewhere to go), one project, one thread. */
function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'rokura-branch-log-'));
  const origin = join(dir, 'origin.git');
  const app = join(dir, 'app');
  mkdirSync(app);
  git(dir, 'init', '--bare', '-b', 'main', origin);
  git(app, 'init', '-q', '-b', 'main');
  git(app, 'config', 'user.email', 't@t');
  git(app, 'config', 'user.name', 't');
  writeFileSync(join(app, 'a.txt'), 'one\n');
  git(app, 'add', '.');
  git(app, 'commit', '-qm', 'init');
  git(app, 'remote', 'add', 'origin', origin);
  git(app, 'push', '-u', 'origin', 'main');

  const host = createHost({
    env: testEnv(join(dir, 'data')),
    loadCatalog: false,
  });

  const {store} = host.context;
  const project = store.createProject({
    name: 'app',
    sources: [{kind: 'folder', path: app}],
  });

  const thread = store.createThread(project.id, 't');
  store.setActive(project.id, thread.id);

  return {host, dir, origin, app, id: thread.id};
}

test('getBranchLog reports null upstream counts and no ahead/behind when clean on main', async () => {
  const {host, id} = setup();
  const log = await host.handlers.getBranchLog(id, undefined);

  assert.equal(log?.branch, 'main');
  assert.equal(log?.base, 'origin/main');
  assert.equal(log?.defaultBranch, 'main');
  assert.equal(log?.ahead, 0);
  assert.equal(log?.behind, 0);
  assert.deepEqual(log?.upstream, {ahead: 0, behind: 0});

  await host.dispose(0);
});

test('getBranchLog with a base override compares against it instead of the default branch', async () => {
  const {host, app, id} = setup();
  git(app, 'checkout', '-qb', 'feature');
  writeFileSync(join(app, 'a.txt'), 'one\ntwo\n');
  git(app, 'add', '.');
  git(app, 'commit', '-qm', 'feature work');

  const auto = await host.handlers.getBranchLog(id, undefined);
  assert.equal(auto?.base, 'origin/main');
  assert.equal(auto?.ahead, 1);

  const overridden = await host.handlers.getBranchLog(id, 'main');
  assert.equal(overridden?.base, 'main');
  assert.equal(overridden?.defaultBranch, 'main');
  assert.equal(overridden?.ahead, 1);
  assert.equal(overridden?.behind, 0);

  await host.dispose(0);
});

test('getBranchLog counts the lines changed since the base: committed, uncommitted and untracked', async () => {
  const {host, app, id} = setup();
  assert.deepEqual((await host.handlers.getBranchLog(id, undefined))?.lines, {
    additions: 0,
    deletions: 0,
  });

  git(app, 'checkout', '-qb', 'feature');
  writeFileSync(join(app, 'a.txt'), 'one\ntwo\n');
  git(app, 'commit', '-qam', 'feature work');
  writeFileSync(join(app, 'a.txt'), 'two\nthree\nfour\n');
  writeFileSync(join(app, 'new.txt'), 'n\nm\n');

  // a.txt went from `one` to `two three four` since main: +3 −1; new.txt adds 2.
  const log = await host.handlers.getBranchLog(id, 'main');
  assert.deepEqual(log?.lines, {additions: 5, deletions: 1});

  await host.dispose(0);
});

test('getBranchLog reports upstream ahead/behind separately from the compare base', async () => {
  const {host, app, id} = setup();
  writeFileSync(join(app, 'a.txt'), 'one\ntwo\n');
  git(app, 'add', '.');
  git(app, 'commit', '-qm', 'local work');

  const log = await host.handlers.getBranchLog(id, undefined);
  assert.equal(log?.ahead, 1);
  assert.deepEqual(log?.upstream, {ahead: 1, behind: 0});

  await host.dispose(0);
});

/** Another clone pushes a commit writing `file` to origin; the checkout under test doesn't have it yet. */
function pushFromElsewhere(
  dir: string,
  origin: string,
  file: string,
  text: string,
) {
  const other = join(dir, 'other');
  git(dir, 'clone', '-q', origin, other);
  git(other, 'config', 'user.email', 't@t');
  git(other, 'config', 'user.name', 't');
  writeFileSync(join(other, file), text);
  git(other, 'add', '.');
  git(other, 'commit', '-qm', 'from elsewhere');
  git(other, 'push', '-q');
}

test('pullChanges fast-forwards from the upstream', async () => {
  const {host, dir, origin, app, id} = setup();
  pushFromElsewhere(dir, origin, 'b.txt', 'b\n');
  // The checkout's remote-tracking ref only updates on fetch; `pull` below does that itself.
  git(app, 'fetch', '-q', 'origin');

  const before = await host.handlers.getBranchLog(id, undefined);
  assert.deepEqual(before?.upstream, {ahead: 0, behind: 1});

  await host.handlers.pullChanges(id, []);

  const after = await host.handlers.getBranchLog(id, undefined);
  assert.deepEqual(after?.upstream, {ahead: 0, behind: 0});
  assert.equal(git(app, 'log', '-1', '--format=%s'), 'from elsewhere');

  await host.dispose(0);
});

test('pullChanges does nothing for a branch with no upstream', async () => {
  const {host, app, id} = setup();
  git(app, 'checkout', '-qb', 'no-upstream');

  // Should not throw even though there's nothing to pull from.
  await host.handlers.pullChanges(id, []);
  assert.equal(git(app, 'rev-parse', '--abbrev-ref', 'HEAD'), 'no-upstream');

  await host.dispose(0);
});

test('pullChanges puts unpushed commits on top of the remote ones when both moved', async () => {
  const {host, dir, origin, app, id} = setup();
  pushFromElsewhere(dir, origin, 'b.txt', 'b\n');
  writeFileSync(join(app, 'c.txt'), 'c\n');
  git(app, 'add', '.');
  git(app, 'commit', '-qm', 'local work');

  await host.handlers.pullChanges(id, []);

  assert.equal(
    git(app, 'log', '--format=%s', '-3'),
    'local work\nfrom elsewhere\ninit',
  );

  const log = await host.handlers.getBranchLog(id, undefined);
  assert.deepEqual(log?.upstream, {ahead: 1, behind: 0});

  await host.dispose(0);
});

test('pullChanges leaves the checkout as it was when unpushed commits conflict with the remote', async () => {
  const {host, dir, origin, app, id} = setup();
  pushFromElsewhere(dir, origin, 'a.txt', 'theirs\n');
  writeFileSync(join(app, 'a.txt'), 'ours\n');
  git(app, 'commit', '-qam', 'local work');
  const head = git(app, 'rev-parse', 'HEAD');

  await assert.rejects(
    async () => host.handlers.pullChanges(id, []),
    /conflict with the remote's/,
  );

  assert.equal(git(app, 'rev-parse', 'HEAD'), head);
  assert.equal(git(app, 'status', '--porcelain'), '');
  assert.throws(() => git(app, 'rev-parse', '--verify', '-q', 'REBASE_HEAD'));

  await host.dispose(0);
});

for (const key of ['pull.rebase', 'branch.main.rebase'])
  test(`pullChanges merges instead when the user set ${key}=false`, async () => {
    const {host, dir, origin, app, id} = setup();
    git(app, 'config', key, 'false');
    pushFromElsewhere(dir, origin, 'b.txt', 'b\n');
    writeFileSync(join(app, 'c.txt'), 'c\n');
    git(app, 'add', '.');
    git(app, 'commit', '-qm', 'local work');

    await host.handlers.pullChanges(id, []);

    // A merge commit has two parents.
    assert.equal(
      git(app, 'rev-list', '--parents', '-1', 'HEAD').split(' ').length,
      3,
    );

    assert.equal(git(app, 'status', '--porcelain'), '');

    await host.dispose(0);
  });

test('pullChanges leaves the checkout as it was when a merge the user asked for conflicts', async () => {
  const {host, dir, origin, app, id} = setup();
  git(app, 'config', 'pull.rebase', 'false');
  pushFromElsewhere(dir, origin, 'a.txt', 'theirs\n');
  writeFileSync(join(app, 'a.txt'), 'ours\n');
  git(app, 'commit', '-qam', 'local work');
  const head = git(app, 'rev-parse', 'HEAD');

  await assert.rejects(
    async () => host.handlers.pullChanges(id, []),
    /conflict with the remote's/,
  );

  assert.equal(git(app, 'rev-parse', 'HEAD'), head);
  assert.equal(git(app, 'status', '--porcelain'), '');
  assert.throws(() => git(app, 'rev-parse', '--verify', '-q', 'MERGE_HEAD'));

  await host.dispose(0);
});
