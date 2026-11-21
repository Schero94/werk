import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';

import {dayKey, threadUsage, UsageCache} from '../src/usage.ts';

const base = {sessionId: 't1'};
let seq = 0;
const started = (at?: number) =>
  ({
    ...base,
    seq: seq++,
    type: 'turn.started',
    text: 'hi',
    ...(at === undefined ? {} : {at}),
  }) as CoreEvent;

const call = (input: number, output: number, cacheRead = 0) =>
  ({
    ...base,
    seq: seq++,
    type: 'context.updated',
    contextTokens: input + output,
    step: {
      inputTokens: input,
      outputTokens: output,
      cacheReadTokens: cacheRead,
      cacheWriteTokens: 0,
    },
  }) as CoreEvent;

const day1 = new Date(2025, 5, 1, 23, 50).getTime();
const day2 = new Date(2025, 5, 2, 9, 0).getTime();
const meta = {
  id: 't1',
  projectId: 'p1',
  createdAt: day1 - 1000,
  updatedAt: day2,
};

test('calls are summed per day of the turn they belong to', () => {
  const entries = threadUsage(meta, [
    started(day1),
    call(100, 10),
    call(200, 20, 50),
    started(day2),
    call(300, 30),
  ]);

  assert.deepEqual(
    entries.map(e => [
      e.day,
      e.calls,
      e.usage.inputTokens,
      e.usage.outputTokens,
      e.usage.cacheReadTokens,
    ]),
    [
      [dayKey(day1), 2, 300, 30, 50],
      [dayKey(day2), 1, 300, 30, 0],
    ],
  );

  assert.ok(
    entries.every(
      e => e.threadId === 't1' && e.projectId === 'p1' && !e.approximate,
    ),
  );
});

test('turns saved before start times were recorded are dated from the thread and marked approximate', () => {
  const entries = threadUsage(meta, [
    started(),
    call(100, 10),
    started(),
    call(100, 10),
  ]);

  assert.deepEqual(
    entries.map(e => [e.day, e.calls, e.approximate]),
    [
      [dayKey(meta.createdAt), 1, true],
      [dayKey(meta.updatedAt), 1, true],
    ],
  );
});

test("observational memory's calls are kept apart, by the model they ran on", () => {
  const observed = (input: number, model?: string) =>
    ({
      ...base,
      seq: seq++,
      type: 'memory.updated',
      phase: 'observed',
      step: {
        inputTokens: input,
        outputTokens: 5,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
      },
      ...(model && {model}),
    }) as CoreEvent;

  const observing = {
    ...base,
    seq: seq++,
    type: 'memory.updated',
    phase: 'observing',
  } as CoreEvent;

  const entries = threadUsage(meta, [
    started(day1),
    call(100, 10),
    observing,
    observed(1000, 'anthropic/claude-haiku-4-5'),
    observed(500, 'anthropic/claude-haiku-4-5'),
    observed(200),
  ]);

  assert.deepEqual(
    entries.map(e => [e.source, e.model, e.calls, e.usage.inputTokens]),
    [
      ['agent', undefined, 1, 100],
      ['observer', 'anthropic/claude-haiku-4-5', 2, 1500],
      ['observer', undefined, 1, 200],
    ],
  );
});

const step = (
  type: 'agent.step' | 'context.updated',
  input: number,
  model?: string,
) =>
  ({
    ...base,
    seq: seq++,
    type,
    agentId: 'a1',
    contextTokens: input,
    step: {
      inputTokens: input,
      outputTokens: 1,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
    },
    ...(model && {model}),
  }) as CoreEvent;

test("subagents' calls are kept apart, priced at the model they name", () => {
  const entries = threadUsage(meta, [
    started(day1),
    step('context.updated', 100),
    step('agent.step', 40, 'anthropic/claude-sonnet-4-5'),
    step('agent.step', 60, 'anthropic/claude-sonnet-4-5'),
    // Recorded before subagent steps named their model: priced as the thread.
    step('agent.step', 7),
  ]);

  assert.deepEqual(
    entries.map(e => [e.source, e.model, e.calls, e.usage.inputTokens]),
    [
      ['agent', undefined, 1, 100],
      ['subagent', 'anthropic/claude-sonnet-4-5', 2, 100],
      ['subagent', undefined, 1, 7],
    ],
  );
});

test("a reviewer thread's calls count as the reviewed thread's review, on the reviewer's model", () => {
  const entries = threadUsage(
    {
      ...meta,
      id: 'r1',
      reviewOf: 't1',
      modelId: 'anthropic/claude-opus-4-5',
    },
    [
      started(day1),
      step('context.updated', 100),
      step('agent.step', 30, 'anthropic/claude-sonnet-4-5'),
    ],
  );

  assert.deepEqual(
    entries.map(e => [e.threadId, e.source, e.model, e.usage.inputTokens]),
    [
      ['t1', 'review', 'anthropic/claude-opus-4-5', 100],
      ['t1', 'review', 'anthropic/claude-sonnet-4-5', 30],
    ],
  );
});

test('the usage cache survives a relaunch, and recomputes a thread whose file changed', async () => {
  const {mkdtempSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const path = await import('node:path');
  const file = path.join(
    mkdtempSync(path.join(tmpdir(), 'rokura-usage-')),
    'usage-cache.json',
  );

  const events = [started(day1), call(100, 10)];
  const m = {...meta, archivedAt: null} as never;
  const first = new UsageCache(file);
  const expected = first.entries(m, 1, () => events);
  first.flush();

  let loads = 0;

  const load = () => {
    loads++;

    return events;
  };

  const relaunched = new UsageCache(file);
  assert.deepEqual(relaunched.entries(m, 1, load), expected);
  assert.equal(loads, 0);
  relaunched.entries(m, 2, load);
  assert.equal(loads, 1);
});

test('turns without recorded usage add nothing', () => {
  const noStep = {
    ...base,
    seq: seq++,
    type: 'context.updated',
    contextTokens: 5,
  } as CoreEvent;

  assert.deepEqual(threadUsage(meta, [started(day1), noStep]), []);
});
