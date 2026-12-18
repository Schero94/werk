import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {memoryTools} from '@n8n-loop/core';
import {
  MemorySecretError,
  type MemoryScope,
  workspaceGroupMemoryScope,
} from '@n8n-loop/protocol';

import {projectMemoryScopes} from '../src/memory/long-term-memory.ts';
import {JsonMemoryStore} from '../src/stores/memory-store.ts';
import type {WorkspaceStore} from '../src/stores/workspace-store.ts';
import {testEnv} from './host-env.ts';

const repo: MemoryScope = {kind: 'repo', remote: 'github.com/acme/api'};
const user: MemoryScope = {kind: 'user'};

function fresh(known: string[] = []) {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-memory-'));

  return {dir, store: new JsonMemoryStore(testEnv(dir), () => known)};
}

const add = (text: string, topic?: string) =>
  ({
    kind: 'add',
    fields: {text, confidence: 'observed', ...(topic && {topic})},
  }) as const;

test('deleting a group forgets even removed entries without touching shared or sibling memory', async () => {
  const {store, dir} = fresh();
  const workspace: MemoryScope = {kind: 'project', projectId: 'p'};
  const group = workspaceGroupMemoryScope('p', 'a');
  const sibling = workspaceGroupMemoryScope('p', 'ab');
  const shared = await store.apply(workspace, add('Shared'), 'user');
  const current = await store.apply(group, add('Private'), 'user');
  const past = await store.apply(group, add('Removed'), 'user');
  assert.ok(shared && current && past);
  await store.noteReads([shared.id, current.id, past.id]);
  await store.apply(group, {kind: 'remove', entryId: past.id}, 'user');
  const propose = (scope: MemoryScope) =>
    store.propose({
      scope,
      change: add('Suggestion'),
      source: 'thread:t',
      origin: 'user',
    });

  await propose(group);
  const keep = await propose(sibling);

  await assert.rejects(store.deleteGroupMemory(workspace));
  await assert.rejects(store.deleteGroupMemory(repo));
  await store.deleteGroupMemory(group);

  const reopened = new JsonMemoryStore(testEnv(dir));
  assert.deepEqual(
    await reopened.find({scopes: [group, workspace], all: true}),
    [shared],
  );

  assert.deepEqual(await reopened.proposals(), [keep]);
  assert.deepEqual(Object.keys(await reopened.reads()), [shared.id]);
  assert.deepEqual(
    (await reopened.changes()).map(r => r.entryId),
    [shared.id],
  );
});

test('a worktree keeps shared memory but changes project memory when reassigned', async () => {
  const {store} = fresh();
  const group = {id: 'a', worktreeIds: ['w']};
  const workspace = {
    projects: [{id: 'p', groups: [group]}],
    thread: () => ({worktreeId: 'w'}),
  } as unknown as WorkspaceStore;

  const load = async () => {
    const {tools} = await memoryTools({
      store,
      threadId: 't',
      ...projectMemoryScopes(workspace, 'p', 't'),
    });

    assert.ok(tools.memory);

    return tools.memory;
  };

  const tool = await load();

  for (const input of [
    {
      action: 'remember',
      scope: 'project',
      text: 'Alpha deployments use staging',
    },
    {action: 'remember', text: 'All packages use pnpm'},
  ]) {
    const gate = await tool.policy.approval?.(input, {} as never);
    await tool.run(input, {approved: gate?.action} as never);
  }

  const [alpha] = await store.find({
    scopes: [workspaceGroupMemoryScope('p', 'a')],
  });

  assert.ok(alpha);
  assert.equal(alpha.text, 'Alpha deployments use staging');
  await store.apply(
    user,
    {
      kind: 'add',
      fields: {...add('Prefers concise answers').fields, links: [alpha.id]},
    },
    'user',
  );

  await store.apply(
    workspaceGroupMemoryScope('p', 'default'),
    add('Default deployments use preview'),
    'user',
  );

  group.worktreeIds = [];
  const moved = await load();
  const search = async (scope?: string) =>
    (await moved.run({action: 'search', scope}, {} as never)).output;

  const all = await search();
  assert.match(all, /concise answers/);
  assert.match(all, /pnpm/);
  assert.match(all, /preview/);
  assert.doesNotMatch(all, /staging/);
  assert.match(await search('workspace'), /pnpm/);
  assert.doesNotMatch(await search('workspace'), /preview/);
  assert.match(await search('project'), /preview/);
  assert.doesNotMatch(await search('project'), /pnpm/);
});

test('project memory follows a worktree moved mid-session, and a card for a deleted project is refused', async () => {
  const {store} = fresh();
  const a = {id: 'a', worktreeIds: ['w']};
  const b = {id: 'b', worktreeIds: [] as string[]};
  const project = {id: 'p', groups: [a, b]};
  const workspace = {
    projects: [project],
    thread: () => ({worktreeId: 'w'}),
  } as unknown as WorkspaceStore;

  let askFirst = false;
  // Built once while the worktree is in project a, as a session builds them at the start of a turn.
  const {tools} = await memoryTools({
    store,
    threadId: 't',
    askFirst: () => askFirst,
    ...projectMemoryScopes(workspace, 'p', 't'),
  });

  const tool = tools.memory;
  assert.ok(tool);
  const inGroup = async (id: string) =>
    (await store.find({scopes: [workspaceGroupMemoryScope('p', id)]})).map(
      e => e.text,
    );

  a.worktreeIds = [];
  b.worktreeIds = ['w'];
  const direct = {action: 'remember', scope: 'project', text: 'Beta uses bun'};
  const gate = await tool.policy.approval?.(direct, {} as never);
  await tool.run(direct, {approved: gate?.action} as never);
  assert.deepEqual(await inGroup('a'), []);
  assert.deepEqual(await inGroup('b'), ['Beta uses bun']);

  askFirst = true;
  const carded = {
    action: 'remember',
    scope: 'project',
    text: 'Beta ships on Fridays',
  };

  const card = await tool.policy.approval?.(carded, {} as never);
  assert.equal(card?.decision, 'ask');
  // The user deletes project b while the card waits; its worktree falls back to Default.
  project.groups = [a];
  await assert.rejects(
    async () => tool.run(carded, {approved: card?.action} as never),
    /no longer in the project/,
  );

  assert.deepEqual(await inGroup('b'), ['Beta uses bun']);
  assert.deepEqual(await inGroup('default'), []);
});

test('a proposal becomes an entry only once approved', async () => {
  const {store} = fresh();
  const proposal = await store.propose({
    scope: repo,
    change: add('Tests need `pnpm turbo test --filter desktop`', 'testing'),
    source: 'thread:t1',
    origin: 'user',
  });

  assert.deepEqual(await store.find({scopes: [repo]}), []);
  assert.equal((await store.proposals([repo])).length, 1);

  const entry = await store.approve(proposal.id, 'user');
  assert.equal(entry?.topic, 'testing');
  assert.equal(entry?.source, 'thread:t1');
  assert.equal((await store.proposals()).length, 0);
  assert.equal((await store.find({scopes: [repo], text: 'TURBO'})).length, 1);
  assert.equal((await store.find({scopes: [user]})).length, 0);
  await assert.rejects(store.approve(proposal.id, 'user'));
});

test('a note kept from a thread remembers the thread, still as the user', async () => {
  const {store} = fresh();
  const kept = await store.apply(
    user,
    add('Uses pnpm'),
    'user',
    undefined,
    'thread:t9',
  );

  const plain = await store.apply(user, add('Prefers tabs'), 'user');

  assert.equal(kept?.source, 'thread:t9');
  assert.equal(kept?.origin, 'user');
  assert.equal(plain?.source, 'user');
});

test('rejected proposals change nothing', async () => {
  const {store} = fresh();
  const p = await store.propose({
    scope: user,
    change: add('Prefers tabs'),
    source: 'thread:t1',
    origin: 'agent',
  });

  await store.reject(p.id);
  assert.deepEqual(await store.find({scopes: [user]}), []);
});

test('edits, removals and reverts are kept in history', async () => {
  const {store} = fresh();
  const entry = (await store.apply(user, add('Uses pnpm'), 'user'))!;
  await store.apply(
    user,
    {kind: 'update', entryId: entry.id, fields: {text: 'Uses pnpm 10'}},
    'user',
  );

  await store.apply(user, {kind: 'remove', entryId: entry.id}, 'user');
  assert.equal(await store.get(entry.id), undefined);

  const back = await store.revert(entry.id, 2, 'user');
  assert.equal(back?.text, 'Uses pnpm 10');
  assert.equal(back?.version, 4);

  const history = await store.history(entry.id);
  assert.deepEqual(
    history.map(r => r.version),
    [1, 2, 3, 4],
  );

  assert.equal(history[2]!.after, null);
});

test('stale, expired and pinned entries', async () => {
  const {store} = fresh();
  const a = (await store.apply(user, add('Old fact'), 'user'))!;
  await store.apply(
    user,
    {kind: 'update', entryId: a.id, fields: {}, status: 'stale'},
    'user',
  );

  await store.apply(
    user,
    {
      kind: 'add',
      fields: {text: 'Expired', confidence: 'observed', expires: 1},
    },
    'user',
  );

  await store.apply(user, add('Newer'), 'user');
  await store.apply(
    user,
    {
      kind: 'add',
      fields: {text: 'Pinned', confidence: 'inferred', pinned: true},
    },
    'user',
  );

  const shown = await store.find({scopes: [user]});
  assert.deepEqual(
    shown.map(e => e.text),
    ['Pinned', 'Newer'],
  );

  assert.equal((await store.find({scopes: [user], all: true})).length, 4);
});

test('entries can only be changed within their scope', async () => {
  const {store} = fresh();
  const e = (await store.apply(repo, add('Repo fact'), 'user'))!;
  await assert.rejects(
    store.apply(user, {kind: 'remove', entryId: e.id}, 'user'),
    /not found/,
  );
});

test('secrets are refused, in proposals and direct writes', async () => {
  const {store} = fresh(['my-saved-key-123']);
  await assert.rejects(
    store.propose({
      scope: user,
      change: add('Key is sk-ant-api03-abcdefghijklmnopqrstuvwxyz'),
      source: 'thread:t1',
      origin: 'tool',
    }),
    MemorySecretError,
  );

  await assert.rejects(
    store.apply(user, add('Use my-saved-key-123 for prod'), 'user'),
    MemorySecretError,
  );

  assert.equal((await store.proposals()).length, 0);
});

test('undo removes what a change added and puts back what it changed', async () => {
  const {store} = fresh();
  const e = await store.apply(repo, add('Uses npm'), 'dream:d1');
  await store.apply(
    repo,
    {kind: 'update', entryId: e!.id, fields: {text: 'Uses pnpm'}},
    'dream:d1',
  );

  assert.equal((await store.undo(e!.id, 2, 'user'))?.text, 'Uses npm');
  assert.equal(await store.undo(e!.id, 1, 'user'), null);
  assert.deepEqual(await store.find({scopes: [repo]}), []);

  const feed = await store.changes({scopes: [repo]});
  assert.equal(feed.length, 4);
  assert.equal(feed[0]!.after, null);
});

test('unanswered proposals expire after a week, and old agent ones on upgrade', async () => {
  const {dir, store} = fresh();
  const p = await store.propose({
    scope: repo,
    change: add('Old suggestion'),
    source: 'thread:t1',
    origin: 'agent',
  });

  const file = path.join(dir, 'memory', 'memory.json');
  const data = JSON.parse(readFileSync(file, 'utf8'));
  data.proposals[0].createdAt = Date.now() - 8 * 24 * 60 * 60_000;
  writeFileSync(file, JSON.stringify(data));
  assert.deepEqual(await new JsonMemoryStore(testEnv(dir)).proposals(), []);

  data.version = 1;
  data.proposals[0].createdAt = Date.now();
  writeFileSync(file, JSON.stringify(data));
  assert.deepEqual(await new JsonMemoryStore(testEnv(dir)).proposals(), []);
  void p;
});

test('another copy of the app sees the same memory', async () => {
  const {dir, store} = fresh();
  await store.apply(user, add('Shared'), 'user');
  const other = new JsonMemoryStore(testEnv(dir));
  assert.equal((await other.find({scopes: [user]}))[0]?.text, 'Shared');
  await other.apply(user, add('From the other'), 'user');
  assert.equal((await store.find({scopes: [user]})).length, 2);
});
