import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {CloudSandbox, localBoxes} from '@n8n-loop/sandbox';

import {createHost} from '../src/index.ts';
import {testEnv} from './host-env.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {cwd, encoding: 'utf8'}).trim();

/** A laptop checkout whose `origin` is a bare repository, as if on GitHub. */
function checkout(dir: string) {
  const origin = join(dir, 'origin.git');
  const work = join(dir, 'app');
  mkdirSync(work);
  git(dir, 'init', '--bare', '-b', 'main', origin);
  git(work, 'init', '-b', 'main');
  git(work, 'config', 'user.email', 't@t');
  git(work, 'config', 'user.name', 't');
  git(work, 'commit', '--allow-empty', '-m', 'init');
  git(work, 'remote', 'add', 'origin', origin);
  git(work, 'push', '-u', 'origin', 'main');

  return {origin, work};
}

test('a cloud thread works, commits and pushes in its box, never in the laptop checkout', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rokura-cloud-'));
  const {origin, work} = checkout(dir);
  const boxes = localBoxes(join(dir, 'boxes'));
  const host = createHost({
    env: {...testEnv(join(dir, 'data')), cloudProvider: boxes},
    loadCatalog: false,
  });

  const {handlers, context: ctx} = host;
  await handlers.createProject({
    name: 'App',
    sources: [{kind: 'folder', path: work}],
  });

  const projectId = ctx.store.activeProjectId!;
  assert.deepEqual(ctx.workspace().placements, ['local', 'cloud']);

  handlers.newThread(projectId, null, 'cloud');
  assert.equal(ctx.workspace().activePlacement, 'cloud');
  const threadId = ctx.store.createThread(
    projectId,
    'Add a readme',
    undefined,
    undefined,
    ctx.store.draftPlacement,
  ).id;

  assert.equal(ctx.store.thread(threadId)?.placement, 'cloud');
  ctx.activate(projectId, threadId);

  const box = ctx.cloud.sandbox(projectId, threadId);
  assert.ok(box instanceof CloudSandbox);
  await box.writeFile('README.md', 'hello\n');

  // The project's machine was saved with the project, so every Cloud thread finds it again after a restart.
  assert.ok(ctx.store.project(projectId)?.cloud?.boxId);
  assert.equal(ctx.store.thread(threadId)?.cloudBoxId, undefined);
  assert.equal(existsSync(join(work, 'README.md')), false);

  const file = await handlers.findFile('README.md');
  assert.deepEqual(file, {folder: 'app', relative: 'README.md'});
  const read = await handlers.readFile('README.md');
  assert.equal(read.type === 'text' && read.text, 'hello\n');

  const state = await handlers.getGitState(threadId, ['README.md']);
  assert.deepEqual(state.uncommittedPaths, ['README.md']);
  const diff = await handlers.getFileDiff(threadId, 'README.md');
  assert.equal(diff.additions, 1);

  const committed = await handlers.commitChanges(
    threadId,
    ['README.md'],
    'Add readme',
  );

  assert.equal(committed.uncommitted, 0);
  assert.equal(committed.unpushed, 1);
  const pushed = await handlers.pushChanges(threadId, ['README.md']);
  assert.equal(pushed.unpushed, 0);

  // Cloud is on the remote's branch, as Local would be, and pushes there; the laptop's checkout is untouched.
  assert.match(git(origin, 'log', '--oneline', 'main'), /Add readme/);
  assert.equal(git(work, 'status', '--porcelain'), '');

  // Snapshots run against the box too.
  const repos = await ctx.threadRepos(threadId);
  assert.equal(repos.length, 1);
  assert.equal(repos[0]!.host, box.git);

  // Deleting a thread keeps the project's machine; resetting Cloud removes it.
  handlers.deleteThread(threadId);
  await new Promise(r => setTimeout(r, 50));
  assert.equal(boxes.boxes.size, 1);
  await ctx.cloud.destroyMachine(projectId);
  assert.equal(boxes.boxes.size, 0);
  assert.equal(
    readFileSync(join(work, '.git', 'HEAD'), 'utf8').trim(),
    'ref: refs/heads/main',
  );

  host.dispose();
});

test('without a cloud sandbox set up, new threads stay on this computer', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rokura-cloud-'));
  const {work} = checkout(dir);
  const host = createHost({
    env: testEnv(join(dir, 'data')),
    loadCatalog: false,
  });

  await host.handlers.createProject({
    name: 'App',
    sources: [{kind: 'folder', path: work}],
  });

  const projectId = host.context.store.activeProjectId!;
  assert.deepEqual(host.context.workspace().placements, ['local']);
  assert.throws(
    () => host.handlers.newThread(projectId, null, 'cloud'),
    /Set one up in Settings/,
  );

  host.dispose();
});

test('a repository known only by URL is a project for cloud threads', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rokura-cloud-'));
  const {origin} = checkout(dir);
  const host = createHost({
    env: {
      ...testEnv(join(dir, 'data')),
      cloudProvider: localBoxes(join(dir, 'boxes')),
      cloudOnly: true,
    },
    loadCatalog: false,
  });

  const ctx = host.context;
  await host.handlers.createProject({
    name: 'Remote',
    sources: [{kind: 'repo', url: `https://example.com/acme/app.git`}],
  });

  const project = ctx.store.project(ctx.store.activeProjectId)!;
  assert.equal(project.sources[0]!.name, 'app');
  assert.deepEqual(ctx.workspace().placements, ['cloud']);
  assert.equal(ctx.workspace().activePlacement, 'cloud');
  assert.throws(
    () => host.handlers.newThread(project.id, null, 'local'),
    /run in the cloud/,
  );

  // The URL is cloned in the box (a local path stands in for the remote here).
  const source = project.sources[0]!;
  assert.equal(source.kind, 'repo');
  if (source.kind === 'repo') source.url = origin;
  const box = ctx.cloud.sandbox(project.id, 't-1');
  const res = await box.exec('git rev-parse --abbrev-ref HEAD');
  assert.match(res.output, /main/);
  host.dispose();
});
