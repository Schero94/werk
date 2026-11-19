import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {CoreEvent, TurnStatus} from '@n8n-loop/protocol';
import type {QueuedMessage} from '@n8n-loop/protocol/host-api/types';

import {
  MessageQueue,
  type OutgoingMessage,
} from '../src/threads/message-queue.ts';

const T = 'thread';

function setup() {
  const state = {
    running: true,
    held: false,
    started: [] as string[],
    steered: [] as string[],
    cancelled: 0,
    queued: [] as QueuedMessage[],
  };

  const queue = new MessageQueue({
    running: () => state.running,
    held: () => state.held,
    start: (_t, m: OutgoingMessage) => {
      state.started.push(m.text);
      state.running = true;
    },
    steer: (_t, m) => {
      if (!state.running) return false;
      state.steered.push(m.text);

      return true;
    },
    unsteer: (_t, i) => state.steered.splice(i, 1).length === 1,
    cancel: () => {
      state.cancelled++;
    },
    onChanged: (_t, queued) => {
      state.queued = queued;
    },
  });

  const add = (text: string) => queue.add(T, {text, attachments: []});
  const idOf = (text: string) => state.queued.find(m => m.text === text)!.id;

  /** Ends the running turn the way the session does, and waits for the queue to react. */
  const finish = async (status: TurnStatus) => {
    queue.onEvent({
      type: 'turn.finished',
      sessionId: T,
      seq: 0,
      status,
      usage: {inputTokens: 0, outputTokens: 0},
    });

    state.running = false;
    await new Promise(r => setImmediate(r));
  };

  return {state, queue, add, idOf, finish};
}

test('queued messages go out one per turn, in order, as each turn completes', async () => {
  const {state, add, finish} = setup();
  add('one');
  add('two');
  assert.deepEqual(state.started, []);
  await finish('completed');
  assert.deepEqual(state.started, ['one']);
  assert.deepEqual(
    state.queued.map(m => m.text),
    ['two'],
  );

  await finish('completed');
  assert.deepEqual(state.started, ['one', 'two']);
  assert.deepEqual(state.queued, []);
});

test('a stopped or failed turn leaves the queue waiting', async () => {
  const {state, add, finish} = setup();
  add('one');
  await finish('cancelled');
  assert.deepEqual(state.started, []);
  assert.equal(state.queued.length, 1);
});

test('sending now stops the turn, then sends that message ahead of the others', async () => {
  const {state, queue, add, idOf, finish} = setup();
  add('one');
  add('two');
  queue.sendNow(T, idOf('two'));
  assert.equal(state.cancelled, 1);
  await finish('cancelled');
  assert.deepEqual(state.started, ['two']);
  assert.deepEqual(
    state.queued.map(m => m.text),
    ['one'],
  );
});

test('steering hands the message to the running turn, and it leaves once the agent takes it', () => {
  const {state, queue, add, idOf} = setup();
  add('use tabs');
  queue.steer(T, idOf('use tabs'));
  assert.deepEqual(state.steered, ['use tabs']);
  assert.equal(state.queued[0]?.steering, true);
  queue.remove(T, idOf('use tabs'));
  assert.equal(
    state.queued.length,
    1,
    "a message being steered can't be removed",
  );

  queue.onEvent({
    type: 'turn.steered',
    sessionId: T,
    seq: 1,
    at: 1,
    text: 'use tabs',
  } as CoreEvent);

  assert.deepEqual(state.queued, []);
});

test('a steered message the turn ended before taking goes back to waiting', async () => {
  const {state, queue, add, idOf, finish} = setup();
  add('use tabs');
  queue.steer(T, idOf('use tabs'));
  await finish('cancelled');
  assert.equal(state.queued[0]?.steering, false);
});

test('with no turn running, a message goes straight out', () => {
  const {state, queue, add, idOf} = setup();
  state.running = false;
  add('hi');
  assert.deepEqual(state.started, ['hi']);
  add('again');
  state.running = false;
  queue.steer(T, idOf('again'));
  assert.deepEqual(state.started, ['hi', 'again']);
});

test('while a git change waits for the place, messages wait behind it, even after the turn completes', async () => {
  const {state, queue, add, finish} = setup();
  state.held = true;
  add('one');
  await finish('completed');
  assert.deepEqual(state.started, []);
  add('two');
  assert.deepEqual(state.started, [], 'an idle thread holds new messages too');

  queue.resume(T);
  assert.deepEqual(state.started, [], 'still held');
  state.held = false;
  queue.resume(T);
  assert.deepEqual(state.started, ['one']);
  assert.deepEqual(
    state.queued.map(m => m.text),
    ['two'],
  );
});
