import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {AppContext} from '../src/app-context.ts';
import {WorkspaceStore} from '../src/stores/workspace-store.ts';
import {threadProjectHost} from '../src/worktrees/thread-project.ts';

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'loop-project-'));
  const store = new WorkspaceStore(null, dir);

  const folder = (name: string) => {
    const p = realpathSync(mkdtempSync(path.join(tmpdir(), `${name}-`)));

    return p;
  };

  const dataDir = folder('data');
  const rokuraDir = folder('rokura');
  const fixDir = path.join(rokuraDir, '.worktrees', 'fix');
  mkdirSync(fixDir, {recursive: true});

  const data = store.createProject({
    name: 'Data Exploration',
    sources: [{kind: 'folder', path: dataDir}],
  });

  const rokura = store.createProject({
    name: 'rokura',
    sources: [{kind: 'folder', path: rokuraDir}],
  });

  // A worktree kept inside its repository, as some setups do.
  store.addWorktree(rokura.id, {
    id: 'wt-fix',
    createdAt: Date.now(),
    repos: [{repoRoot: rokuraDir, path: fixDir, branch: 'fix'}],
  } as never);

  const thread = store.createThread(data.id, 'Look at events', 'model-1');
  store.setActive(data.id, thread.id);
  const calls: string[] = [];

  const ctx = {
    store,
    threads: {
      retarget: (id: string, mounts: {path: string}[], opts: unknown) => {
        calls.push(
          `retarget ${id} ${mounts.map(m => m.path).join(',')} ${JSON.stringify(opts)}`,
        );

        return true;
      },
      invalidate: (id: string) => calls.push(`invalidate ${id}`),
    },
    activate: (projectId: string, threadId: string) => {
      store.setActive(projectId, threadId);
      calls.push(`activate ${projectId} ${threadId}`);
    },
    broadcastWorkspace: () => calls.push('workspace'),
    broadcastSession: () => calls.push('session'),
  } as unknown as AppContext;

  return {store, ctx, data, rokura, thread, dataDir, rokuraDir, fixDir, calls};
}

test("a path in another project names it; the thread's own and unknown ones don't", () => {
  const {ctx, thread, dataDir, rokuraDir} = setup();
  const host = threadProjectHost(ctx, thread.id);

  assert.deepEqual(host.placeOf(path.join(rokuraDir, 'src/new-file.ts')), {
    kind: 'project',
    path: path.join(rokuraDir, 'src/new-file.ts'),
    name: 'rokura',
    here: 'the Data Exploration project',
  });

  assert.equal(host.placeOf(path.join(dataDir, 'a.sql')), undefined);
  assert.equal(host.placeOf('notebooks/a.sql'), undefined);
  assert.equal(host.placeOf('/definitely/not/a/project/x'), undefined);
});

test('the deepest folder wins: a worktree inside its repository is that worktree', () => {
  const {store, ctx, rokura, fixDir, rokuraDir} = setup();
  const t = store.createThread(rokura.id, 'Fix login', 'model-1');
  const host = threadProjectHost(ctx, t.id);

  assert.deepEqual(host.placeOf(path.join(fixDir, 'a.ts')), {
    kind: 'worktree',
    path: path.join(fixDir, 'a.ts'),
    name: 'the fix worktree',
    to: 'fix',
    here: 'your main checkout',
  });

  assert.equal(host.placeOf(path.join(rokuraDir, 'a.ts')), undefined);
});

test('plan names both projects and refuses the one the thread is in', () => {
  const {ctx, thread, rokuraDir} = setup();
  const host = threadProjectHost(ctx, thread.id);

  assert.deepEqual(
    {...host.plan('ROKURA'), projectId: '…'},
    {
      projectId: '…',
      from: 'Data Exploration',
      to: 'rokura',
      folders: [rokuraDir],
    },
  );

  assert.throws(() => host.plan('Data Exploration'), /already in/);
  assert.throws(() => host.plan('nope'), /No project is called "nope"/);
});

test('moving points the thread, its sandbox and the open view at the new project', async () => {
  const {store, ctx, thread, rokura, rokuraDir, calls} = setup();
  const host = threadProjectHost(ctx, thread.id);

  const text = await host.apply({domain: 'project', ...host.plan('rokura')});

  assert.equal(store.thread(thread.id)?.projectId, rokura.id);
  assert.equal(store.thread(thread.id)?.worktreeId, null);
  assert.equal(store.activeThreadId, thread.id);
  assert.deepEqual(calls, [
    `retarget ${thread.id} ${rokuraDir} {"unrelated":true}`,
    `invalidate ${thread.id}`,
    `activate ${rokura.id} ${thread.id}`,
  ]);

  assert.match(text, /now in the rokura project/);
  // Once moved, rokura is home and Data Exploration is elsewhere.
  assert.equal(host.placeOf(path.join(rokuraDir, 'a.ts')), undefined);
});

test("a thread that isn't open moves without opening it", async () => {
  const {store, ctx, data, thread, calls} = setup();
  const other = store.createThread(data.id, 'Other', 'model-1');
  store.setActive(data.id, other.id);
  const host = threadProjectHost(ctx, thread.id);

  await host.apply({domain: 'project', ...host.plan('rokura')});

  assert.equal(store.activeThreadId, other.id);
  assert.deepEqual(calls.slice(-2), ['workspace', 'session']);
});

test('a failed sandbox move leaves the thread where it was', async () => {
  const {store, ctx, data, thread} = setup();

  (ctx.threads as {retarget: unknown}).retarget = () => {
    throw new Error('bad folder');
  };

  const host = threadProjectHost(ctx, thread.id);

  await assert.rejects(
    host.apply({domain: 'project', ...host.plan('rokura')}),
    /Couldn't move this thread: bad folder/,
  );

  assert.equal(store.thread(thread.id)?.projectId, data.id);
});
