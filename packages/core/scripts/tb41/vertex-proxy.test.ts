import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {VERTEX_PROJECT} from './budget.ts';
import {startVertexProxy} from './vertex-proxy.ts';

const sseStream = [
  {
    type: 'message_start',
    message: {
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      content: [],
      model: 'claude-opus-5-5',
      usage: {
        input_tokens: 10,
        cache_creation_input_tokens: 5,
        cache_read_input_tokens: 100,
        cache_creation: {ephemeral_5m_input_tokens: 4},
      },
    },
  },
  {
    type: 'content_block_start',
    index: 0,
    content_block: {type: 'text', text: ''},
  },
  {
    type: 'content_block_delta',
    index: 0,
    delta: {type: 'text_delta', text: 'hello'},
  },
  {type: 'content_block_stop', index: 0},
  {
    type: 'message_delta',
    delta: {stop_reason: 'end_turn'},
    usage: {output_tokens: 2},
  },
  {type: 'message_stop'},
]
  .map(e => 'data: ' + JSON.stringify(e) + '\n\n')
  .join('');

test('vertex-proxy injects host ADC token, streams SSE, and meters budget.json', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'tb41-proxy-'));
  const ledgerPath = join(dir, 'budget.json');
  t.after(() => rmSync(dir, {recursive: true, force: true}));

  writeFileSync(ledgerPath, JSON.stringify({spent: 0, calls: 0}));

  const seen: {url: string; auth: string | null}[] = [];
  const proxy = await startVertexProxy({
    host: '127.0.0.1',
    port: 0,
    budgetDir: dir,
    liveFlag: VERTEX_PROJECT,
    getAuthToken: async () => 'host-adc-secret-token',
    upstreamFetch: async (input, init) => {
      const headers = new Headers(init?.headers);
      seen.push({url: String(input), auth: headers.get('authorization')});

      return new Response(sseStream, {
        status: 200,
        headers: {'content-type': 'text/event-stream'},
      });
    },
  });

  t.after(() => proxy.close());

  // Main model call (Opus 5.5)
  const res1 = await fetch(`${proxy.url}/claude-opus-5-5:streamRawPredict`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: 'Bearer container-dummy-token',
    },
    body: JSON.stringify({
      anthropic_version: 'vertex-2023-10-16',
      max_tokens: 1024,
    }),
  });

  assert.equal(res1.status, 200);
  const body1 = await res1.text();
  assert.match(body1, /"text":"hello"/);
  assert.equal(seen[0]?.auth, 'Bearer host-adc-secret-token');
  assert.match(seen[0]?.url ?? '', /claude-opus-5-5:streamRawPredict$/);

  const ledger1 = JSON.parse(readFileSync(ledgerPath, 'utf8'));
  assert.equal(ledger1.spent, 1280);
  assert.equal(ledger1.calls, 1);

  // Observer model call (Sonnet 5.5)
  const res2 = await fetch(`${proxy.url}/claude-sonnet-5-5:streamRawPredict`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({
      anthropic_version: 'vertex-2023-10-16',
      max_tokens: 1024,
    }),
  });

  assert.equal(res2.status, 200);
  await res2.text();

  const ledger2 = JSON.parse(readFileSync(ledgerPath, 'utf8'));
  assert.equal(ledger2.calls, 2);
  assert.ok(ledger2.spent > ledger1.spent);

  // Disallowed model rejected
  const res3 = await fetch(`${proxy.url}/evil-model:streamRawPredict`, {
    method: 'POST',
    body: '{}',
  });

  assert.equal(res3.status, 403);
});
