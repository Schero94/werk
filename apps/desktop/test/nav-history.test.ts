import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  arrive,
  mouseNavDirection,
  type Steps,
} from '../src/renderer/src/app/nav-history.ts';

interface Place {
  thread: string;
  view: {tab: string | null};
}

const at = (thread: string, tab: string | null): Place => ({
  thread,
  view: {tab},
});

const visible = (l: Place) => JSON.stringify([l.thread, l.view.tab]);
const tabs = (s: Steps<Place>) => s.stack.map(l => l.view.tab);

/** The chat beside a pane with a terminal in front. */
const split = [null, 'term'];
const onChat: Steps<Place> = {
  stack: [at('a', 'file'), at('b', null)],
  index: 1,
};

test('a new place is added after the one the user is on, and what was ahead goes', () => {
  const back: Steps<Place> = {...onChat, index: 0};
  const next = arrive(back, at('c', null), visible, [null], [null]);
  assert.deepEqual(next.stack, [at('a', 'file'), at('c', null)]);
  assert.equal(next.index, 1);
});

test('the place the user is already on adds nothing', () => {
  assert.equal(arrive(onChat, at('b', null), visible, split, split), onChat);
});

test('the focus moving to a tab another pane has in front adds no entry', () => {
  let steps = onChat;

  for (const tab of ['term', null, 'term', null, 'term'])
    steps = arrive(steps, at('b', tab), visible, split, split);

  // Kept as it is now, to come back to; Back still leaves for the thread before.
  assert.deepEqual(steps.stack, [at('a', 'file'), at('b', 'term')]);
  assert.equal(steps.index, 1);
});

test('the focus moving between panes keeps what is ahead', () => {
  const back: Steps<Place> = {
    stack: [at('b', null), at('b', 'notes')],
    index: 0,
  };

  const next = arrive(back, at('b', 'term'), visible, split, split);
  assert.deepEqual(tabs(next), ['term', 'notes']);
  assert.equal(next.index, 0);
});

test('a tab picked in the pane with the focus adds an entry', () => {
  const next = arrive(onChat, at('b', 'notes'), visible, split, [
    'notes',
    'term',
  ]);

  assert.deepEqual(tabs(next), ['file', null, 'notes']);
  assert.equal(next.index, 2);
});

test('a tab picked in a pane without the focus leaves that pane’s tab behind, for Back to bring back', () => {
  const next = arrive(onChat, at('b', 'notes'), visible, split, [
    null,
    'notes',
  ]);

  assert.deepEqual(tabs(next), ['file', 'term', 'notes']);
  assert.equal(next.index, 2);
});

test('a tab in view that moves over the one in focus adds an entry, and Back has the one it covered', () => {
  // The terminal leaves its pane for the chat's, in front of the chat.
  const next = arrive(onChat, at('b', 'term'), visible, split, ['term']);
  assert.deepEqual(tabs(next), ['file', null, 'term']);
  assert.equal(next.index, 2);
});

test('a tab in view that moves over another pane’s leaves that pane’s tab behind', () => {
  const was = [null, 'term', 'notes'];
  // The terminal leaves its pane for the one with the notes; the chat keeps its own.
  const next = arrive(onChat, at('b', 'term'), visible, was, [null, 'term']);
  assert.deepEqual(tabs(next), ['file', 'notes', 'term']);
  assert.equal(next.index, 2);
});

test('the same tab in another thread is another place', () => {
  const next = arrive(onChat, at('c', 'term'), visible, split, split);
  assert.deepEqual(next.stack.at(-1), at('c', 'term'));
  assert.equal(next.stack.length, 3);
});

test('no more than a hundred places are kept', () => {
  let steps: Steps<Place> = {stack: [], index: -1};

  for (let i = 0; i < 120; i++)
    steps = arrive(steps, at(`t${i}`, null), visible, [null], [null]);

  assert.equal(steps.stack.length, 100);
  assert.equal(steps.index, 99);
  assert.equal(steps.stack[0]!.thread, 't20');
});

test('mouse side buttons 3 and 4 map to back and forward, ignoring primary, middle and right buttons', () => {
  assert.equal(mouseNavDirection(3), 'back');
  assert.equal(mouseNavDirection(4), 'forward');
  assert.equal(mouseNavDirection(0), null);
  assert.equal(mouseNavDirection(1), null);
  assert.equal(mouseNavDirection(2), null);
  assert.equal(mouseNavDirection(5), null);
});
