import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';

import {shareStructure} from '../src/renderer/src/app/share-structure.ts';
import {endsInOpenFence} from '../src/renderer/src/components/markdown-blocks.ts';
import {
  type GroupCache,
  groupItems,
  groupItemsCached,
} from '../src/renderer/src/features/transcript/group-items.ts';
import {
  emptyTranscript,
  reduce,
} from '../src/renderer/src/features/transcript/transcript-reducer.ts';

let seq = 0;
const ev = (e: object) => ({sessionId: 't1', seq: seq++, ...e}) as CoreEvent;
const usage = {inputTokens: 1, outputTokens: 1};

function turn(text: string, reply: string[]): CoreEvent[] {
  return [
    ev({type: 'turn.started', text, at: 1}),
    ev({
      type: 'tool.started',
      callId: `${text}-c`,
      tool: 'read_file',
      input: {path: 'a'},
    }),
    ev({type: 'tool.output', callId: `${text}-c`, chunk: 'ab'}),
    ev({type: 'tool.output', callId: `${text}-c`, chunk: 'cd'}),
    ev({type: 'tool.finished', callId: `${text}-c`, ok: true}),
    ...reply.map(t => ev({type: 'assistant.delta', text: t})),
    ev({type: 'turn.finished', status: 'completed', usage, steps: []}),
  ];
}

const strip = (x: unknown) =>
  JSON.parse(
    JSON.stringify(x, (k, v) =>
      k === 'id' && typeof v === 'string' && v.startsWith('local-') ? 'L' : v,
    ),
  );

test('batched events build the same transcript as one at a time', () => {
  const events = [
    ...turn('one', ['Hel', 'lo']),
    ...turn('two', ['a', 'b', 'c']),
  ];

  const oneByOne = events.reduce(
    (s, event) => reduce(s, {type: 'event', event}),
    emptyTranscript,
  );

  const batched = reduce(emptyTranscript, {type: 'events', events});
  assert.deepEqual(strip(batched.items), strip(oneByOne.items));
});

test('a batch changes its own item list in place, never the one it started from', () => {
  const before = reduce(emptyTranscript, {
    type: 'load',
    events: turn('one', ['Hel', 'lo']),
  });

  const items = before.items.slice();
  const last = items.at(-1);
  const after = reduce(before, {
    type: 'events',
    events: [
      ev({type: 'turn.started', text: 'two', at: 2}),
      ev({type: 'tool.started', callId: 'x', tool: 'read_file', input: {}}),
      ev({type: 'tool.finished', callId: 'x', ok: true}),
      ev({type: 'assistant.delta', text: 'a'}),
      ev({type: 'assistant.delta', text: 'b'}),
      ev({type: 'memory.updated', phase: 'observing'}),
    ],
  });

  assert.deepEqual(before.items, items);
  assert.equal(before.items.at(-1), last);
  assert.notEqual(after.items, before.items);
  // Unchanged items keep their identity.
  assert.equal(after.items[0], before.items[0]);
  assert.equal(emptyTranscript.items.length, 0);

  // A later batch copies again rather than changing the list the last one returned.
  const shown = after.items.slice();
  reduce(after, {
    type: 'events',
    events: [ev({type: 'tool.started', callId: 'y', tool: 'read_file'})],
  });

  assert.deepEqual(after.items, shown);
});

test('a call being written gets its input in place, and a call taken back with its turn can start again', () => {
  const write = ev({type: 'tool.started', callId: 'w', tool: 'edit'});
  const run = ev({
    type: 'tool.started',
    callId: 'w',
    tool: 'edit_file',
    input: {path: 'a'},
  });

  const t = reduce(emptyTranscript, {
    type: 'load',
    events: [ev({type: 'turn.started', text: 'a', at: 1}), write, run],
  });

  const tools = t.items.filter(i => i.kind === 'tool');
  assert.equal(tools.length, 1);
  assert.deepEqual(tools[0], {
    kind: 'tool',
    id: 'w',
    tool: 'edit_file',
    input: {path: 'a'},
    output: '',
    status: 'running',
    writing: undefined,
  });

  // Withdrawn turns leave the transcript; the same call id starting again is a new row, one event at a time or batched.
  const withdrawn = ev({
    type: 'turn.finished',
    status: 'cancelled',
    withdrawn: true,
    usage,
  });

  const again = ev({type: 'turn.started', text: 'b', at: 2});
  for (const next of [
    [withdrawn, again, run].reduce(
      (s, event) => reduce(s, {type: 'event', event}),
      t,
    ),
    reduce(t, {type: 'events', events: [withdrawn, again, run]}),
  ])
    assert.equal(next.items.filter(i => i.kind === 'tool').length, 1);
});

test('cached grouping matches grouping the whole thread, and reuses earlier turns', () => {
  const cache: {current: GroupCache | null} = {current: null};
  let state = reduce(emptyTranscript, {
    type: 'load',
    events: [...turn('one', ['x']), ...turn('two', ['y'])],
  });

  const first = groupItemsCached(state.items, cache);
  assert.deepEqual(first, groupItems(state.items));

  state = reduce(state, {
    type: 'events',
    events: [
      ev({type: 'turn.started', text: 'three', at: 1}),
      ev({type: 'assistant.delta', text: 'z'}),
    ],
  });

  // A new turn changes earlier turns' turnsAfter, so this regroups everything.
  assert.deepEqual(
    groupItemsCached(state.items, cache),
    groupItems(state.items),
  );

  const before = groupItemsCached(state.items, cache);

  state = reduce(state, {
    type: 'events',
    events: [ev({type: 'assistant.delta', text: 'zz'})],
  });

  const after = groupItemsCached(state.items, cache);
  assert.deepEqual(after, groupItems(state.items));
  assert.equal(after[0], before[0]);
});

test('shareStructure keeps unchanged parts and returns prev when equal', () => {
  const prev = {
    threads: [
      {id: 'a', status: 'idle'},
      {id: 'b', status: 'idle'},
    ],
    n: 1,
  };

  const same = shareStructure(prev, structuredClone(prev));
  assert.equal(same, prev);
  const next = shareStructure(prev, {
    threads: [
      {id: 'b', status: 'running'},
      {id: 'a', status: 'idle'},
    ],
    n: 1,
  });

  assert.notEqual(next, prev);
  assert.equal(next.threads[1], prev.threads[0]);
  assert.equal(next.threads[0]!.status, 'running');
});

test('endsInOpenFence', () => {
  assert.equal(endsInOpenFence('text\n```js\nconst a'), true);
  assert.equal(endsInOpenFence('```js\nconst a\n```'), false);
  assert.equal(endsInOpenFence('plain'), false);
});
