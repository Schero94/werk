import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {UsageLog} from '../src/usage-log.ts';
import {dayKey} from '../src/usage.ts';

const usage = (input: number) => ({
  inputTokens: input,
  outputTokens: 1,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
});

test('calls are summed per day, thread, kind and model, and kept across a relaunch', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'rokura-usage-log-')), 'u.json');
  const log = new UsageLog(file);
  const title = {
    threadId: 't1',
    projectId: 'p1',
    source: 'title' as const,
    model: 'anthropic/claude-haiku-4-5',
  };

  log.add({...title, usage: usage(10)});
  log.add({...title, usage: usage(20)});
  log.add({...title, source: 'review', usage: usage(500)});

  const entries = new UsageLog(file).entries();
  assert.deepEqual(
    entries.map(e => [e.day, e.source, e.calls, e.usage.inputTokens]),
    [
      [dayKey(Date.now()), 'title', 2, 30],
      [dayKey(Date.now()), 'review', 1, 500],
    ],
  );
});

test('days older than a year and a bit are dropped', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'rokura-usage-log-')), 'u.json');
  const log = new UsageLog(file);
  const base = {threadId: 't1', projectId: 'p1', source: 'title' as const};
  log.add({...base, day: '2000-01-01', usage: usage(1)});
  log.add({...base, usage: usage(1)});
  assert.equal(log.entries().length, 1);
});
