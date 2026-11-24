import assert from 'node:assert/strict';
import {test} from 'node:test';

import {answerSummary, runDigest} from '../src/host-api/run-digest.ts';
import {nextRunAt} from '../src/host-api/schedule.ts';
import type {CoreEvent} from '../src/index.ts';

const at = (d: number, h: number, m = 0) =>
  new Date(2026, 2, d, h, m).getTime();

test('daily: later today, else tomorrow', () => {
  const s = {kind: 'daily', time: '09:00'} as const;
  assert.equal(nextRunAt(s, at(10, 8)), at(10, 9));
  assert.equal(nextRunAt(s, at(10, 9)), at(11, 9));
});

test('weekdays skip the weekend', () => {
  // Friday 13 March 2026, after the run.
  assert.equal(
    nextRunAt({kind: 'weekdays', time: '09:00'}, at(13, 10)),
    at(16, 9),
  );
});

test('weekly lands on its day', () => {
  // Tuesday 10th → next Sunday is the 15th.
  assert.equal(
    nextRunAt({kind: 'weekly', day: 0, time: '18:30'}, at(10, 8)),
    at(15, 18, 30),
  );

  // On the day but past the time: a week later.
  assert.equal(
    nextRunAt({kind: 'weekly', day: 2, time: '07:00'}, at(10, 8)),
    at(17, 7),
  );
});

test('hourly at a minute', () => {
  assert.equal(
    nextRunAt({kind: 'hourly', minute: 15}, at(10, 8, 5)),
    at(10, 8, 15),
  );

  assert.equal(
    nextRunAt({kind: 'hourly', minute: 15}, at(10, 8, 15)),
    at(10, 9, 15),
  );
});

test('keeps the wall-clock time across a DST change', () => {
  // Wherever the tests run, the next day's run is at 09:00 local.
  const next = new Date(nextRunAt({kind: 'daily', time: '09:00'}, at(28, 10)));
  assert.equal(next.getHours(), 9);
  assert.equal(next.getDate(), 29);
});

const e = (seq: number, rest: object) =>
  ({sessionId: 's', seq, ...rest}) as CoreEvent;

test('digest: the answer after the last tool call, and what it waits on', () => {
  const events = [
    e(0, {type: 'turn.started', text: 'go'}),
    e(1, {type: 'assistant.delta', text: 'Looking…'}),
    e(2, {type: 'tool.started', callId: 'c', tool: 'bash'}),
    e(3, {type: 'assistant.delta', text: '**Done**: 3 merged'}),
    e(4, {
      type: 'approval.request',
      requestId: 'r1',
      action: {kind: 'exec', command: 'ls'},
    }),
    e(5, {type: 'approval.resolved', requestId: 'r1', approved: true}),
    e(6, {
      type: 'approval.request',
      requestId: 'r2',
      action: {kind: 'exec', command: 'git push'},
    }),
  ];

  const running = runDigest(events);
  assert.equal(running.answer, '**Done**: 3 merged');
  assert.equal(running.status, null);
  assert.deepEqual(
    running.pending.map(p => p.requestId),
    ['r2'],
  );

  assert.equal(answerSummary(running.answer), 'Done: 3 merged');

  const done = runDigest([
    ...events,
    e(7, {
      type: 'turn.finished',
      status: 'completed',
      usage: {inputTokens: 1, outputTokens: 1},
    }),
  ]);

  assert.equal(done.status, 'completed');
  assert.deepEqual(done.pending, []);
});
