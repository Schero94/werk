import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from 'node:fs';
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

test('reserve before fetch and retain reservation on incomplete stream', async t => {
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

  const read = () => JSON.parse(readFileSync(path, 'utf8'));
  const mock = t.mock.method(globalThis, 'fetch', async () => {
    if (!existsSync(join(dir, 'uncapped'))) assert.equal(read().pending, true);

    return new Response(stream);
  });

  writeFileSync(
    path,
    JSON.stringify({spent: 1890000000, calls: 0, pending: false}),
  );

  await send();
  assert.equal(read().spent, 1890001280);
  await assert.rejects(send());
  assert.equal(mock.mock.callCount(), 1);
  writeFileSync(join(dir, 'uncapped'), '');
  await (await send()).text();
  assert.equal(read().spent, 1890002560);
  rmSync(join(dir, 'uncapped'));
  writeFileSync(path, JSON.stringify({spent: 0, calls: 0, pending: false}));
  mock.mock.mockImplementation(async () => new Response('broken'));
  await assert.rejects(send());
  await assert.rejects(send());
  assert.equal(mock.mock.callCount(), 3);
  assert.equal(read().pending, true);
});
