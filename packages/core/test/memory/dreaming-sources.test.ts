import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {
  MemoryChange,
  MemoryEntry,
  MemoryProposalInput,
  MemoryScope,
  MemoryStore,
} from '@n8n-loop/protocol';
import {MockLanguageModelV4} from 'ai/test';

import {
  alignLabels,
  aroundTurn,
  checkPriority,
  dream,
  parseDream,
  recheckAfter,
} from '../../src/index.ts';

const DAY = 24 * 60 * 60_000;
const now = Date.UTC(2026, 10, 7);

const entry = (id: string, over: Partial<MemoryEntry> = {}): MemoryEntry => ({
  id,
  text: `Entry ${id} says something`,
  topic: 'general',
  scope: {kind: 'repo', remote: 'github.com/acme/api'},
  source: 'thread:t1',
  origin: 'agent',
  confidence: 'observed',
  status: 'active',
  createdAt: now - 60 * DAY,
  updatedAt: now - 60 * DAY,
  version: 1,
  ...over,
});

test('facts from outside or from code are checked sooner than what the user said', () => {
  assert.equal(recheckAfter(entry('a', {origin: 'tool'})), 7 * DAY);
  assert.equal(
    recheckAfter(
      entry('a', {evidence: {kind: 'other', from: 'web:https://x.dev'}}),
    ),
    7 * DAY,
  );

  assert.equal(
    recheckAfter(
      entry('a', {evidence: {kind: 'file-read', from: 'file:src/a.ts'}}),
    ),
    14 * DAY,
  );

  assert.equal(
    recheckAfter(entry('a', {evidence: {kind: 'user-said', from: 'user'}})),
    30 * DAY,
  );
});

test('check priority: not due is 0, and what gets read goes first', () => {
  const fresh = entry('a', {checkedAt: now - DAY});
  assert.equal(checkPriority(fresh, now), 0);

  const due = entry('b', {checkedAt: now - 40 * DAY});
  assert.ok(checkPriority(due, now, 10) > checkPriority(due, now, 0));
  // Never checked beats checked long ago at the same age.
  assert.ok(
    checkPriority(entry('c'), now) >
      checkPriority(entry('d', {checkedAt: now - 60 * DAY}), now),
  );
});

test('the source is shown around the turn an entry came from', () => {
  const text = Array.from(
    {length: 30},
    (_, i) => `[turn ${i + 1}] User: message ${i + 1}`,
  ).join('\n');

  const w = aroundTurn(text, 20, 200);
  assert.ok(w.includes('[turn 19]'));
  assert.ok(w.includes('[turn 20]'));
  assert.ok(!w.includes('[turn 2]'));
  // Without a turn: the end.
  assert.ok(aroundTurn(text, undefined, 100).includes('[turn 30]'));
});

test('MOVE files an entry under a system and removes it here; LINK links both ways', () => {
  const a = entry('a', {evidence: {kind: 'other', from: 'mcp:hex'}});
  const b = entry('b');
  const out = parseDream(
    'MOVE a | system:Hex\nLINK b, a',
    [a, b],
    a.scope,
    'dream:x',
  );

  const add = out.find(p => p.change.kind === 'add')!;
  assert.deepEqual(add.scope, {kind: 'system', name: 'hex'});
  assert.equal(
    add.change.kind === 'add' && add.change.fields.evidence?.from,
    'mcp:hex',
  );

  assert.ok(
    out.some(p => p.change.kind === 'remove' && p.change.entryId === 'a'),
  );

  // a was claimed by the move, so only b gets its link.
  const links = out.filter(
    p => p.change.kind === 'update' && p.change.fields.links,
  );

  assert.deepEqual(
    links.map(p => p.change.kind === 'update' && p.change.entryId),
    ['b'],
  );
});

test('ADD only counts patterns from conversations that were shown, at most two', () => {
  const out = parseDream(
    [
      'ADD testing | Runs tests before every commit | t9',
      'ADD testing | Asks for short replies | t2, t3',
      'ADD style | Prefers named exports | t2',
      'ADD style | A third pattern | t3',
    ].join('\n'),
    [entry('a')],
    {kind: 'user'},
    'dream:x',
    {recent: new Set(['t2', 't3']), now},
  );

  assert.equal(out.length, 2);
  assert.equal(out[0]!.source, 'thread:t2');
  assert.equal(
    out[0]!.change.kind === 'add' && out[0]!.change.fields.confidence,
    'inferred',
  );
});

test('a system label needs a usable name, else it is elsewhere', () => {
  const [hex, none] = alignLabels(
    [
      {
        index: 1,
        kind: 'gotcha',
        about: 'system',
        system: 'Hex',
        sameAs: 0,
        why: 'x',
      },
      {
        index: 2,
        kind: 'gotcha',
        about: 'system',
        system: '',
        sameAs: 0,
        why: 'x',
      },
    ],
    2,
    [],
  );

  assert.equal(hex!.about, 'system');
  assert.equal(hex!.system, 'hex');
  assert.equal(none!.about, 'elsewhere');
});

// Tidying: what a run is told about each entry, and which of its changes wait for the user

/** A model that answers with `lines`, and a store that records what was applied and what was proposed. */
function tidy(entries: MemoryEntry[], lines: string[]) {
  const applied: MemoryChange[] = [];
  const proposed: MemoryChange[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{type: 'text', text: lines.join('\n')}],
      finishReason: {unified: 'stop', raw: 'stop'},
      usage: {
        inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
        outputTokens: {total: 5, text: 5, reasoning: 0},
      },
      warnings: [],
    }),
  });

  const store = {
    find: async () => entries,
    reads: async () => ({}),
    proposals: async () => [],
    apply: async (_scope: MemoryScope, change: MemoryChange) => {
      applied.push(change);

      return null;
    },
    propose: async (p: MemoryProposalInput) => {
      proposed.push(p.change);
    },
  } as unknown as MemoryStore;

  const asked = () =>
    JSON.stringify(model.doGenerateCalls.at(-1)?.prompt ?? '');

  return {model, store, applied, proposed, asked};
}

test('a run is told which entries name code that is gone, and marks them out of date', async () => {
  const a = entry('a', {text: 'Memory is filtered by `pickLastingFacts()`'});
  const b = entry('b', {text: 'Tests run with pnpm test'});
  const t = tidy([a, b], ['STALE a | names code that is gone']);
  const result = await dream({
    store: t.store,
    scope: a.scope,
    model: {model: t.model},
    runId: 'x',
    gone: async () => ({a: ['pickLastingFacts']}),
  });

  assert.match(t.asked(), /\[gone from the code: pickLastingFacts\]/);
  assert.doesNotMatch(t.asked(), /pnpm test \[gone/);
  // A project's memory is changed directly; it can be undone from the entry's history.
  assert.deepEqual(t.applied, [
    {kind: 'update', entryId: 'a', fields: {}, status: 'stale'},
  ]);

  assert.equal(result.applied, 1);
});

test('in the user’s own memory, filing is done directly and what changes an entry waits for them', async () => {
  const user: MemoryScope = {kind: 'user'};
  const a = entry('a', {scope: user, text: 'Only commit staged changes'});
  const b = entry('b', {
    scope: user,
    text: 'Wants approvals reachable from the browser view',
  });

  const t = tidy(
    [a, b],
    [
      'RETOPIC a | git-workflow',
      'CUES a | commit, git, stage, push',
      'STALE b | a feature they wanted, not a way of working',
    ],
  );

  await dream({
    store: t.store,
    scope: user,
    model: {model: t.model},
    runId: 'x',
  });

  assert.deepEqual(t.applied, [
    {kind: 'update', entryId: 'a', fields: {topic: 'git-workflow'}},
    {
      kind: 'update',
      entryId: 'a',
      fields: {cues: ['commit', 'git', 'stage', 'push']},
    },
  ]);

  assert.deepEqual(t.proposed, [
    {kind: 'update', entryId: 'b', fields: {}, status: 'stale'},
  ]);
});
