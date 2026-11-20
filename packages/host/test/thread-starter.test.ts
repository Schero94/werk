import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, mkdtempSync, realpathSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';

import type {AppContext} from '../src/app-context.ts';
import {GitLocks} from '../src/git/git-locks.ts';
import {WorkspaceStore} from '../src/stores/workspace-store.ts';
import {threadStarterHost} from '../src/threads/thread-starter.ts';

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, {cwd, encoding: 'utf8'}).trim();

function setup(opts: {failStart?: boolean} = {}) {
  const dir = mkdtempSync(path.join(tmpdir(), 'loop-starter-'));
  const store = new WorkspaceStore(null, dir);
  // App's folder is a git checkout on main, with one commit.
  const repo = realpathSync(mkdtempSync(path.join(tmpdir(), 'a-')));
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(path.join(repo, 'a.txt'), 'one\n');
  git(repo, 'add', '.');
  git(
    repo,
    '-c',
    'user.email=t@t',
    '-c',
    'user.name=t',
    'commit',
    '-qm',
    'init',
  );

  const app = store.createProject({
    name: 'App',
    sources: [{kind: 'folder', path: repo}],
  });

  // App is a git checkout; Docs is a plain folder.
  store.setRepoIdentities(
    app.id,
    new Map([
      [
        app.sources[0]!.id,
        {remote: 'github.com/acme/app', defaultBranch: 'main'},
      ],
    ]),
  );

  const docs = store.createProject({
    name: 'Docs',
    sources: [{kind: 'folder', path: mkdtempSync(path.join(tmpdir(), 'd-'))}],
  });

  const parent = store.createThread(app.id, 'Plan the release', 'model-1');
  const started: {threadId: string; text: string}[] = [];
  const events = new Map<string, CoreEvent[]>();

  const ctx = {
    store,
    env: {dataDir: path.join(dir, 'data')},
    gitLocks: new GitLocks(),
    settings: {modelFor: (id?: string) => ({id: id ?? 'default'})},
    placements: () => ['local'],
    runtime: () => ({}),
    gitQueue: {holds: () => false},
    queue: {add: () => null},
    broadcastWorkspace: () => {},
    startTurn: (threadId: string, m: {text: string}) => {
      if (opts.failStart) throw new Error('No key for that model.');
      started.push({threadId, text: m.text});
    },
    threads: {
      status: () => 'idle',
      peekEvents: (id: string) => events.get(id) ?? [],
      discard: () => {},
    },
  } as unknown as AppContext;

  return {
    repo,
    store,
    app,
    docs,
    parent,
    started,
    events,
    host: threadStarterHost(ctx, parent.id),
  };
}

test('a new thread runs where this one does by default, and can go to any project; checkouts go by their default branch', async () => {
  const {host, app, docs} = setup();
  const plan = await host.plan({
    title: 'Write notes',
    prompt: 'Draft the notes.',
  });

  assert.equal(plan.projectId, app.id);
  assert.equal(plan.worktreeId, null);
  assert.equal(plan.placement, 'local');
  assert.deepEqual(
    plan.places.map(p => `${p.projectName}/${p.name}`),
    ['App/main', 'Docs/Project folder'],
  );

  const elsewhere = await host.plan({title: 't', prompt: 'p', project: 'docs'});
  assert.equal(elsewhere.projectId, docs.id);
  await assert.rejects(
    async () => host.plan({title: 't', prompt: 'p', project: 'Nope'}),
    /no project called Nope/,
  );
});

test('starting a thread makes it with the planned id, links it to its parent and sends the prompt', async () => {
  const {host, store, parent, started} = setup();
  const plan = await host.plan({
    title: 'Write notes',
    prompt: 'Draft the notes.',
  });

  const text = await host.start({domain: 'thread', ...plan});

  const child = store.thread(plan.threadId);
  assert.ok(child);
  assert.equal(child.startedBy, parent.id);
  assert.equal(child.title, 'Write notes');
  assert.equal(child.modelId, 'model-1');
  assert.deepEqual(started, [
    {threadId: plan.threadId, text: 'Draft the notes.'},
  ]);

  assert.match(text, /Started the thread "Write notes"/);
  await assert.rejects(
    async () => host.start({domain: 'thread', ...plan}),
    /already been started/,
  );
});

test('a place that is not offered is refused', async () => {
  const {host} = setup();
  const plan = await host.plan({title: 't', prompt: 'p'});
  await assert.rejects(
    async () => host.start({domain: 'thread', ...plan, worktreeId: 'gone'}),
    /isn't there anymore/,
  );
});

test('with a branch, the thread starts in a new worktree cut from the branch this thread is on', async () => {
  const {host, store, app, repo, started} = setup();
  git(repo, 'switch', '-q', '-c', 'spike');

  const plan = await host.plan({
    title: 'Login fix',
    prompt: 'Fix login.',
    branch: 'fix/login',
  });

  assert.deepEqual(plan.newWorktree, {branch: 'fix/login', base: 'spike'});
  assert.equal(plan.worktreeId, null);
  // Nothing is made until the user approves.
  assert.equal(store.project(app.id)!.worktrees?.length ?? 0, 0);

  const text = await host.start({domain: 'thread', ...plan});
  const [made] = store.project(app.id)!.worktrees!;
  assert.ok(made);
  assert.equal(made.repos[0]!.branch, 'fix/login');
  assert.ok(existsSync(made.repos[0]!.path));
  assert.equal(store.thread(plan.threadId)!.worktreeId, made.id);
  assert.deepEqual(started, [{threadId: plan.threadId, text: 'Fix login.'}]);
  assert.match(text, /a new worktree on fix\/login, cut from spike/);
});

test('with a branch, from picks the base; a taken or unknown branch is refused when planned', async () => {
  const {host, repo} = setup();
  git(repo, 'branch', 'taken');

  const plan = await host.plan({
    title: 't',
    prompt: 'p',
    branch: 'fix/a',
    from: 'taken',
  });

  assert.equal(plan.newWorktree?.base, 'taken');
  await assert.rejects(
    async () => host.plan({title: 't', prompt: 'p', branch: 'taken'}),
    /a branch called taken already/,
  );

  await assert.rejects(
    async () =>
      host.plan({title: 't', prompt: 'p', branch: 'fix/b', from: 'nope'}),
    /no branch called nope/,
  );
});

test('a new worktree goes again when its thread cannot start', async () => {
  const {host, store, app, repo} = setup({failStart: true});
  const plan = await host.plan({title: 't', prompt: 'p', branch: 'fix/c'});
  await assert.rejects(
    async () => host.start({domain: 'thread', ...plan}),
    /No key/,
  );

  assert.equal(store.project(app.id)!.worktrees?.length ?? 0, 0);
  assert.equal(store.thread(plan.threadId), undefined);
  assert.equal(git(repo, 'branch', '--list', 'fix/c'), '');
});

test('check reports only the threads this one started, with what they last wrote', async () => {
  const {host, store, app, events} = setup();
  assert.equal(host.check(), "This thread hasn't started any threads.");

  const plan = await host.plan({title: 'Write notes', prompt: 'Draft.'});
  await host.start({domain: 'thread', ...plan});
  events.set(plan.threadId, [
    {type: 'turn.started'},
    {type: 'assistant.delta', text: 'Notes are in NOTES.md.'},
    {type: 'turn.finished', status: 'completed'},
  ] as unknown as CoreEvent[]);

  assert.equal(
    host.check(),
    `- Write notes (id ${plan.threadId}): finished. Last wrote: Notes are in NOTES.md.`,
  );

  assert.match(
    host.check(plan.threadId),
    /What it last wrote:\nNotes are in NOTES\.md\./,
  );

  const other = store.createThread(app.id, 'Unrelated');
  assert.throws(() => host.check(other.id), /didn't start a thread/);
});
