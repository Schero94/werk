import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {AppContext} from '../src/app-context.ts';
import {WorkspaceStore} from '../src/stores/workspace-store.ts';
import {threadProjectHost} from '../src/worktrees/thread-project.ts';

async function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'loop-project-'));
  const store = await WorkspaceStore.open(null, dir);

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

test("a path in another project names it; the thread's own and unknown ones don't", async () => {
  const {ctx, thread, dataDir, rokuraDir} = await setup();
  const host = threadProjectHost(ctx, thread.id);

  assert.deepEqual(host.placeOf(path.join(rokuraDir, 'src/new-file.ts')), {
    kind: 'project',
    path: path.join(rokuraDir, 'src/new-file.ts'),
    name: 'rokura',
    here: 'the Data Exploration workspace',
  });

  assert.equal(host.placeOf(path.join(dataDir, 'a.sql')), undefined);
  assert.equal(host.placeOf('notebooks/a.sql'), undefined);
  assert.equal(host.placeOf('/definitely/not/a/project/x'), undefined);
});

test('the deepest folder wins: a worktree inside its repository is that worktree', async () => {
  const {store, ctx, rokura, fixDir, rokuraDir} = await setup();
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

test('plan names both projects and refuses the one the thread is in', async () => {
  const {ctx, thread, rokuraDir} = await setup();
  const host = threadProjectHost(ctx, thread.id);

  assert.deepEqual(
    {...host.plan({action: 'move', to: 'ROKURA'}), projectId: '…'},
    {
      action: 'move',
      projectId: '…',
      from: 'Data Exploration',
      to: 'rokura',
      folders: [rokuraDir],
    },
  );

  assert.throws(
    () => host.plan({action: 'move', to: 'Data Exploration'}),
    /already in/,
  );

  assert.throws(
    () => host.plan({action: 'move', to: 'nope'}),
    /No workspace is called "nope"/,
  );
});

test('moving points the thread, its sandbox and the open view at the new project', async () => {
  const {store, ctx, thread, rokura, rokuraDir, calls} = await setup();
  const host = threadProjectHost(ctx, thread.id);

  const text = await host.apply({
    domain: 'project',
    ...host.plan({action: 'move', to: 'rokura'}),
  });

  assert.equal(store.thread(thread.id)?.projectId, rokura.id);
  assert.equal(store.thread(thread.id)?.worktreeId, null);
  assert.equal(store.activeThreadId, thread.id);
  assert.deepEqual(calls, [
    `retarget ${thread.id} ${rokuraDir} {"unrelated":true}`,
    `invalidate ${thread.id}`,
    `activate ${rokura.id} ${thread.id}`,
  ]);

  assert.match(text, /now in the rokura workspace/);
  // Once moved, rokura is home and Data Exploration is elsewhere.
  assert.equal(host.placeOf(path.join(rokuraDir, 'a.ts')), undefined);
});

test("a thread that isn't open moves without opening it", async () => {
  const {store, ctx, data, thread, calls} = await setup();
  const other = store.createThread(data.id, 'Other', 'model-1');
  store.setActive(data.id, other.id);
  const host = threadProjectHost(ctx, thread.id);

  await host.apply({
    domain: 'project',
    ...host.plan({action: 'move', to: 'rokura'}),
  });

  assert.equal(store.activeThreadId, other.id);
  assert.deepEqual(calls.slice(-2), ['workspace', 'session']);
});

test('a failed sandbox move leaves the thread where it was', async () => {
  const {store, ctx, data, thread} = await setup();

  (ctx.threads as {retarget: unknown}).retarget = () => {
    throw new Error('bad folder');
  };

  const host = threadProjectHost(ctx, thread.id);

  await assert.rejects(
    host.apply({
      domain: 'project',
      ...host.plan({action: 'move', to: 'rokura'}),
    }),
    /Couldn't move this thread: bad folder/,
  );

  assert.equal(store.thread(thread.id)?.projectId, data.id);
});

test('create plans a new local project, validates paths, and defaults the name', async () => {
  const {ctx, thread, rokuraDir} = await setup();
  const newDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'new-proj-')));
  const host = threadProjectHost(ctx, thread.id);

  assert.deepEqual(host.plan({action: 'create', dirs: [newDir]}), {
    action: 'create',
    from: 'Data Exploration',
    to: path.basename(newDir),
    folders: [newDir],
    move: false,
    canMove: true,
  });

  assert.deepEqual(
    host.plan({action: 'create', name: 'My App', dirs: [newDir], move: true}),
    {
      action: 'create',
      from: 'Data Exploration',
      to: 'My App',
      folders: [newDir],
      move: true,
      canMove: true,
    },
  );

  assert.throws(
    () => host.plan({action: 'create'}),
    /needs at least one folder/,
  );

  assert.throws(
    () => host.plan({action: 'create', dirs: ['relative/path']}),
    /must be absolute/,
  );

  assert.throws(
    () => host.plan({action: 'create', dirs: ['/definitely/not/existing/dir']}),
    /does not exist/,
  );

  assert.throws(
    () => host.plan({action: 'create', dirs: [rokuraDir]}),
    /already exists: "rokura"/,
  );
});

test('create registers a project without moving, or with moving when requested', async () => {
  const {store, ctx, data, thread, calls} = await setup();
  const dirA = realpathSync(mkdtempSync(path.join(tmpdir(), 'alpha-')));
  const dirB = realpathSync(mkdtempSync(path.join(tmpdir(), 'beta-')));
  const host = threadProjectHost(ctx, thread.id);

  const stayText = await host.apply({
    domain: 'project',
    ...host.plan({action: 'create', name: 'Alpha', dirs: [dirA]}),
  });

  const alpha = store.projects.find(p => p.name === 'Alpha');
  assert.ok(alpha);
  assert.equal(store.thread(thread.id)?.projectId, data.id);
  assert.match(stayText, /Added the Alpha workspace/);
  assert.match(stayText, /stays in Data Exploration/);
  assert.ok(calls.includes('workspace'));

  const moveText = await host.apply({
    domain: 'project',
    ...host.plan({action: 'create', name: 'Beta', dirs: [dirB], move: true}),
  });

  const beta = store.projects.find(p => p.name === 'Beta');
  assert.ok(beta);
  assert.equal(store.thread(thread.id)?.projectId, beta.id);
  assert.match(moveText, /Added the Beta workspace/);
  assert.match(moveText, /now in the Beta workspace/);
});

test('create respects cloud-only mode and supports git repos', async () => {
  const {store, ctx, thread} = await setup();
  (ctx as {env?: {cloudOnly?: boolean}}).env = {cloudOnly: true};
  const newDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'cloud-deny-')));
  const host = threadProjectHost(ctx, thread.id);

  assert.throws(
    () => host.plan({action: 'create', dirs: [newDir]}),
    /in the cloud/,
  );

  assert.throws(
    () => host.plan({action: 'create', repos: [{url: 'not-a-url'}]}),
    /https or ssh URL/,
  );

  const plan = host.plan({
    action: 'create',
    repos: [{url: 'https://github.com/n8n-io/n8n.git', branch: 'main'}],
    move: true,
  });

  assert.deepEqual(plan, {
    action: 'create',
    from: 'Data Exploration',
    to: 'n8n',
    folders: [],
    repos: [{url: 'https://github.com/n8n-io/n8n.git', branch: 'main'}],
    move: false,
    canMove: false,
  });

  const text = await host.apply({domain: 'project', ...plan});
  const created = store.projects.find(p => p.name === 'n8n');
  assert.ok(created);
  assert.equal(created.sources[0]?.kind, 'repo');
  assert.match(text, /Added the n8n workspace/);
});

test('show includes current workspace settings and update applies changes', async () => {
  const {store, ctx, data, thread} = await setup();
  const extraDir = realpathSync(mkdtempSync(path.join(tmpdir(), 'extra-')));
  const host = threadProjectHost(ctx, thread.id);

  const shown = host.show();
  assert.match(shown, /Data Exploration workspace/);
  assert.match(shown, /Long-term memory: On/);
  assert.match(shown, /Warn about shared commits: Off/);

  const plan = host.plan({
    action: 'update',
    name: 'Analytics',
    icon: {glyph: 'rocket', color: 'blue', background: false},
    add_dirs: [extraDir],
    warn_shared_commits: true,
    memory: false,
    worktree_copy: {mode: 'add', patterns: ['.env.local']},
    default_placement: 'cloud',
    machine_size: 'large',
  });

  assert.equal(plan.action, 'update');
  assert.equal(plan.from, 'Data Exploration');
  assert.equal(plan.to, 'Analytics');
  assert.equal(plan.changes?.length, 8);

  const result = await host.apply({domain: 'project', ...plan});
  assert.match(result, /Updated Analytics's settings/);

  const updated = store.project(data.id)!;
  assert.equal(updated.name, 'Analytics');
  assert.deepEqual(updated.icon, {
    glyph: 'rocket',
    color: 'blue',
    background: false,
  });

  assert.equal(updated.sources.length, 2);
  assert.equal(updated.warnSharedCommits, true);
  assert.equal(updated.memoryOff, true);
  assert.deepEqual(updated.worktreeCopy, {
    mode: 'add',
    patterns: ['.env.local'],
  });

  assert.equal(updated.defaultPlacement, 'cloud');
  assert.equal(updated.machineSize, 'large');

  // Re-applying identical values fails as a no-op.
  assert.throws(
    () => host.plan({action: 'update', name: 'Analytics', memory: false}),
    /Nothing would change/,
  );

  // Invalid icon glyph/color and removing the last folder are refused.
  assert.throws(
    () => host.plan({action: 'update', icon: {glyph: 'not-a-glyph'}}),
    /Unknown icon glyph/,
  );

  assert.throws(
    () => host.plan({action: 'update', icon: {color: 'not-a-color'}}),
    /Unknown icon color/,
  );

  assert.throws(
    () =>
      host.plan({
        action: 'update',
        remove_dirs: updated.sources
          .filter(s => s.kind === 'folder')
          .map(s => s.path),
      }),
    /must keep at least one/,
  );
});
