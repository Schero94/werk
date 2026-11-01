import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {testEnv} from './host-env.ts';

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {encoding: 'utf8'}).trim();

test('a worktree thread is snapshotted, owned by this host, and its snapshot dropped with it', async () => {
  const {WorkspaceStore} =
    await import('../src/main/stores/workspace-store.ts');
  const {SettingsStore} = await import('../src/main/stores/settings-store.ts');
  const {ThreadSnapshots} = await import('../src/main/thread-snapshots.ts');
  const {hostId} = await import('@rokura/host');

  const dataDir = mkdtempSync(path.join(tmpdir(), 'rokura-snap-data-'));
  const repo = mkdtempSync(path.join(tmpdir(), 'rokura-snap-repo-'));
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '.');
  git(
    repo,
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-qm',
    'init',
  );

  const store = new WorkspaceStore(null, dataDir);
  const project = store.createProject({
    name: 'p',
    sources: [{kind: 'folder', path: repo}],
  });

  const worktreeId = 'w1';
  store.addWorktree(project.id, {
    id: worktreeId,
    createdAt: Date.now(),
    repos: [{repoRoot: repo, path: repo, branch: 'main', baseBranch: null}],
  });

  const thread = store.createThread(project.id, 'hi', undefined, worktreeId);
  assert.equal(thread.owner?.hostId, hostId(dataDir));

  writeFileSync(path.join(repo, 'a.txt'), 'two\n');
  const snapshots = new ThreadSnapshots(
    store,
    new SettingsStore(testEnv(dataDir)),
    () => {},
  );
  await snapshots.flush([thread.id]);
  const ref = `refs/rokura/${thread.id}`;
  assert.equal(git(repo, 'show', `${ref}:a.txt`), 'two');

  store.deleteThread(thread.id);
  await new Promise(r => setTimeout(r, 300));
  assert.throws(() => git(repo, 'rev-parse', '--verify', '-q', ref));
});
