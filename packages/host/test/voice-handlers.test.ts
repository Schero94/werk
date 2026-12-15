import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import type {AddressInfo} from 'node:net';
import {test} from 'node:test';

import type {AppContext} from '../src/app-context.ts';
import {voiceHandlers} from '../src/handlers/voice-handlers.ts';

function fakeCtx(
  conn: {apiKey: string; baseURL?: string} | null,
  voiceControlEnabled = true,
): AppContext {
  return {
    settings: {
      openaiConnection: () => conn,
      featureFlag: (id: string) =>
        id === 'voiceControl' ? voiceControlEnabled : false,
    },
  } as unknown as AppContext;
}

test('voiceRealtimeConnect rejects when voiceControl feature flag is off', async () => {
  const handlers = voiceHandlers(fakeCtx({apiKey: 'sk-test-key'}, false));
  await assert.rejects(
    () => handlers.voiceRealtimeConnect({sdp: 'v=0\r\n'}),
    /Voice control is disabled/,
  );
});

test('voiceRealtimeConnect throws clear error when no OpenAI key is configured', async () => {
  const handlers = voiceHandlers(fakeCtx(null));
  await assert.rejects(
    () => handlers.voiceRealtimeConnect({sdp: 'v=0\r\n'}),
    /No OpenAI API key found/,
  );
});

test('voiceRealtimeConnect exchanges SDP and falls back when primary model is unavailable', async t => {
  const seenModels: string[] = [];
  const server = createServer(async (req, res) => {
    assert.equal(req.url, '/v1/realtime/calls');
    assert.equal(req.headers.authorization, 'Bearer sk-test-key');
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const body = Buffer.concat(chunks).toString('utf8');
    const modelMatch = body.match(/"model":"([^"]+)"/);
    const model = modelMatch?.[1] ?? '';
    seenModels.push(model);

    if (seenModels.length === 1) {
      res.writeHead(404, {'Content-Type': 'application/json'});
      res.end(JSON.stringify({error: {message: 'Model not found'}}));

      return;
    }

    res.writeHead(201, {'Content-Type': 'application/sdp'});
    res.end('v=0\r\no=answer\r\n');
  });

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const {port} = server.address() as AddressInfo;

  const handlers = voiceHandlers(
    fakeCtx({apiKey: 'sk-test-key', baseURL: `http://127.0.0.1:${port}/v1`}),
  );

  const result = await handlers.voiceRealtimeConnect({
    sdp: 'v=0\r\no=offer\r\n',
    outputModalities: ['text'],
  });

  assert.equal(seenModels.length, 2);
  assert.equal(seenModels[0], 'gpt-realtime-2.1');
  assert.equal(seenModels[1], 'gpt-realtime');
  assert.equal(result.model, 'gpt-realtime');
  assert.equal(result.sdp, 'v=0\r\no=answer\r\n');
});
