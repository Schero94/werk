import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {
  GitJobOutcome,
  WorktreeResult,
} from '@n8n-loop/protocol/host-api/types';

import {GitQueue, type GitPlace} from '../src/git/git-queue.ts';

const W1: GitPlace = {projectId: 'p', worktreeId: 'w1', placement: 'local'};
const LOCAL: GitPlace = {projectId: 'p', worktreeId: null, placement: 'local'};

const ok = (message: string): WorktreeResult => ({
  message,
  blocked: null,
  warnings: [],
  conflicts: [],
  worktreeId: null,
});

const tick = () => new Promise(r => setImmediate(r));

function setup() {
  const state = {
    /** Thread id → its place and whether it's working. */
    threads: new Map<string, {place: GitPlace; busy: boolean}>([
      ['a', {place: W1, busy: true}],
      ['b', {place: W1, busy: true}],
      ['c', {place: W1, busy: false}],
      ['l', {place: LOCAL, busy: false}],
    ]),
    ran: [] as string[],
    finished: [] as GitJobOutcome[],
    released: [] as GitPlace[],
    cancelled: [] as string[],
  };

  const same = (x: GitPlace, y: GitPlace) =>
    x.projectId === y.projectId && x.worktreeId === y.worktreeId;

  const queue = new GitQueue({
    busy: place =>
      [...state.threads]
        .filter(([, t]) => t.busy && same(t.place, place))
        .map(([id]) => id),
    placeOf: id => state.threads.get(id)?.place,
    cancel: id => state.cancelled.push(id),
    onChanged: () => {},
    onFinished: o => state.finished.push(o),
    onReleased: p => state.released.push(p),
  });

  const add = (label: string, place = W1) =>
    queue.add({...place, kind: 'update', label, place: 'w'}, async () => {
      state.ran.push(label);

      return ok(label);
    });

  const idle = (id: string) => {
    state.threads.get(id)!.busy = false;
    queue.check();
  };

  return {state, queue, add, idle};
}

test('a job waits for every working thread in its place, then runs and releases the place', async () => {
  const {state, queue, add, idle} = setup();
  add('update');
  assert.ok(queue.holds('c'), 'an idle thread in the place holds its messages');
  assert.ok(!queue.holds('l'), "another place isn't held");

  idle('a');
  await tick();
  assert.deepEqual(state.ran, []);

  idle('b');
  await tick();
  assert.deepEqual(state.ran, ['update']);
  assert.equal(state.finished[0]?.result?.message, 'update');
  assert.deepEqual(state.released, [W1]);
  assert.ok(!queue.holds('a'));
});

test('jobs in a place run in order, and the place is released after the last', async () => {
  const {state, add, idle} = setup();
  add('update');
  add('pull');
  idle('a');
  idle('b');
  await tick();
  await tick();
  assert.deepEqual(state.ran, ['update', 'pull']);
  assert.equal(state.released.length, 1);
});

test('running now stops the turns it waits for; removing a job releases its place', async () => {
  const {state, queue, add} = setup();
  const job = add('update');
  queue.runNow(job.id);
  assert.deepEqual(state.cancelled, ['a', 'b']);

  queue.remove(job.id);
  assert.deepEqual(queue.list(), []);
  assert.deepEqual(state.released, [W1]);
});

test('a job in a quiet place runs at once', async () => {
  const {state, add} = setup();
  add('pull', LOCAL);
  await tick();
  assert.deepEqual(state.ran, ['pull']);
});
