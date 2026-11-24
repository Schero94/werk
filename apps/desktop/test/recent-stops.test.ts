import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  type Front,
  moveFront,
  returnStop,
} from '../src/renderer/src/app/recent-stops.ts';

/** The front after switching to each stop in turn. */
const visit = (...stops: string[]) =>
  stops.reduce<Front | undefined>((f, s) => moveFront(f, s, null), undefined);

const strip = ['chat', 'a1', 'a2', 'a3'];

test('closing a tab opened from the chat goes back to the chat', () => {
  assert.equal(returnStop(visit('chat', 'a2'), 'a2', strip), 'chat');
});

test('closing a tab goes back to the one before it, not its neighbour', () => {
  assert.equal(returnStop(visit('chat', 'a3', 'a1'), 'a1', strip), 'a3');
});

test('only the first close goes back; the next takes a neighbour', () => {
  const back = moveFront(visit('chat', 'a3', 'a1'), 'a3', 'a1');
  assert.equal(returnStop(back, 'a3', ['chat', 'a2', 'a3']), undefined);
});

test('the stop it came from being closed since leaves the neighbour', () => {
  assert.equal(
    returnStop(visit('chat', 'a3', 'a1'), 'a1', ['chat', 'a1', 'a2']),
    undefined,
  );
});

test('closing a stop that is not in front goes nowhere', () => {
  assert.equal(returnStop(visit('chat', 'a3'), 'a2', strip), undefined);
});

test('pages are stops like tabs', () => {
  assert.equal(
    returnStop(visit('a1', 'page:new-artifact'), 'page:new-artifact', [
      ...strip,
      'page:new-artifact',
    ]),
    'a1',
  );
});
