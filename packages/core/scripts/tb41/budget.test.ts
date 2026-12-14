import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {charge, guardedFetch} from './budget.ts';

const stream = [
  {
    type: 'message_start',
    message: {
      usage: {
        input_tokens: 10,
        cache_creation_input_tokens: 5,
        cache_read_input_tokens: 100,
        cache_creation: {ephemeral_5m_input_tokens: 4},
      },
    },
  },
  {type: 'message_delta', usage: {output_tokens: 2}},
  {type: 'message_stop'},
]
  .map(e => 'data: ' + JSON.stringify(e) + '\n\n')
  .join('');

test('counts input, both cache durations, hits and output', () => {
  assert.equal(charge(stream), 1280);
  assert.throws(() => charge(stream.slice(0, -10)));
  assert.throws(() => charge(stream.replace('output_tokens', 'missing')));
});

test('streams concurrently without a budget lock and records spend', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'tb41-'));
  const path = join(dir, 'budget.json');
  t.after(() => rmSync(dir, {recursive: true, force: true}));
  process.env.TB41_BUDGET_DIR = dir;
  process.env.TB41_LIVE = 'instance-ai-494613';

  const send = () =>
    guardedFetch(
      'https://aiplatform.googleapis.com/v1/projects/instance-ai-494613/locations/global/publishers/anthropic/models/claude-opus-5-5:streamRawPredict',
      {
        method: 'POST',
        body: JSON.stringify({
          max_tokens: 16384,
          output_config: {effort: 'max'},
          tools: [{name: 'shell'}],
        }),
      },
    );

  const mock = t.mock.method(
    globalThis,
    'fetch',
    async () => new Response(stream),
  );

  writeFileSync(path, JSON.stringify({spent: 0, calls: 0}));

  // Two overlapping requests succeed without locking.
  const [r1, r2] = await Promise.all([send(), send()]);
  await Promise.all([r1.text(), r2.text()]);
  assert.equal(mock.mock.callCount(), 2);

  const ledger = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(ledger.spent, 2560);
  assert.equal(ledger.calls, 2);
});
