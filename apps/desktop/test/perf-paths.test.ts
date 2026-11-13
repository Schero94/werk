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
