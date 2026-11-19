import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';

import type {AppContext} from '../src/app-context.ts';
import {WorkspaceStore} from '../src/stores/workspace-store.ts';
import {threadStarterHost} from '../src/threads/thread-starter.ts';

function setup() {
  const dir = mkdtempSync(path.join(tmpdir(), 'loop-starter-'));
  const store = new WorkspaceStore(null, dir);
  const app = store.createProject({
    name: 'App',
    sources: [{kind: 'folder', path: mkdtempSync(path.join(tmpdir(), 'a-'))}],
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
    env: {},
    settings: {modelFor: (id?: string) => ({id: id ?? 'default'})},
    placements: () => ['local'],
    runtime: () => ({}),
    gitQueue: {holds: () => false},
    queue: {add: () => null},
    broadcastWorkspace: () => {},
    startTurn: (threadId: string, m: {text: string}) =>
      started.push({threadId, text: m.text}),
    threads: {
      status: () => 'idle',
      peekEvents: (id: string) => events.get(id) ?? [],
      discard: () => {},
    },
  } as unknown as AppContext;

  return {
    store,
    app,
    docs,
    parent,
    started,
    events,
    host: threadStarterHost(ctx, parent.id),
  };
}

test('a new thread runs where this one does by default, and can go to any project; checkouts go by their default branch', () => {
  const {host, app, docs} = setup();
  const plan = host.plan({title: 'Write notes', prompt: 'Draft the notes.'});
  assert.equal(plan.projectId, app.id);
  assert.equal(plan.worktreeId, null);
  assert.equal(plan.placement, 'local');
  assert.deepEqual(
    plan.places.map(p => `${p.projectName}/${p.name}`),
    ['App/main', 'Docs/Project folder'],
  );

  const elsewhere = host.plan({title: 't', prompt: 'p', project: 'docs'});
  assert.equal(elsewhere.projectId, docs.id);
  assert.throws(
    () => host.plan({title: 't', prompt: 'p', project: 'Nope'}),
    /no project called Nope/,
  );
});

test('starting a thread makes it with the planned id, links it to its parent and sends the prompt', () => {
  const {host, store, parent, started} = setup();
  const plan = host.plan({title: 'Write notes', prompt: 'Draft the notes.'});
  const text = host.start({domain: 'thread', ...plan});

  const child = store.thread(plan.threadId);
  assert.ok(child);
  assert.equal(child.startedBy, parent.id);
  assert.equal(child.title, 'Write notes');
  assert.equal(child.modelId, 'model-1');
  assert.deepEqual(started, [
    {threadId: plan.threadId, text: 'Draft the notes.'},
  ]);

  assert.match(text, /Started the thread "Write notes"/);
  assert.throws(
    () => host.start({domain: 'thread', ...plan}),
    /already been started/,
  );
});

test('a place that is not offered is refused', () => {
  const {host} = setup();
  const plan = host.plan({title: 't', prompt: 'p'});
  assert.throws(
    () => host.start({domain: 'thread', ...plan, worktreeId: 'gone'}),
    /isn't there anymore/,
  );
});

test('check reports only the threads this one started, with what they last wrote', () => {
  const {host, store, app, events} = setup();
  assert.equal(host.check(), "This thread hasn't started any threads.");

  const plan = host.plan({title: 'Write notes', prompt: 'Draft.'});
  host.start({domain: 'thread', ...plan});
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
