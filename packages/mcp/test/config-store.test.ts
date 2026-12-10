import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  DocumentMcpConfig,
  ExternalOAuthCallback,
  McpService,
  type McpDocument,
} from '../src/index.ts';

function doc(): McpDocument & {text?: string} {
  const d: McpDocument & {text?: string} = {
    read: () => d.text,
    write: text => {
      d.text = text;
    },
  };

  return d;
}

const saved = (text: string | undefined) =>
  Object.keys(
    (JSON.parse(text ?? '{}') as {mcpServers?: object}).mcpServers ?? {},
  ).sort();

test('single document stores both remote URL and local command servers', async () => {
  const account = doc();
  const service = new McpService({
    config: new DocumentMcpConfig(account, 'mcp/servers.json'),
  });

  await service.handle({
    type: 'mcp.save',
    name: 'notion',
    config: {url: 'https://mcp.notion.com/mcp'},
  });

  await service.handle({
    type: 'mcp.save',
    name: 'local',
    config: {command: 'node', args: ['server.mjs']},
  });

  assert.deepEqual(saved(account.text), ['local', 'notion']);
  assert.deepEqual(
    service
      .view()
      .servers.map(s => s.name)
      .sort(),
    ['local', 'notion'],
  );

  await service.handle({
    type: 'mcp.setDisabled',
    name: 'notion',
    disabled: true,
  });

  await service.handle({type: 'mcp.remove', name: 'local'});
  assert.deepEqual(saved(account.text), ['notion']);
  assert.equal(
    (JSON.parse(account.text!) as {mcpServers: {notion: {disabled?: boolean}}})
      .mcpServers.notion.disabled,
    true,
  );
});

test('cloud-only MCP hides existing local command servers on read, preserves them on write, and blocks adding new ones', async () => {
  const account = doc();
  account.text = JSON.stringify({
    mcpServers: {
      desktopLocal: {command: 'node', args: ['server.mjs']},
      linear: {url: 'https://mcp.linear.app/mcp'},
    },
  });

  const prevEnv = process.env.TEST_CLOUD_MCP_SECRET;
  process.env.TEST_CLOUD_MCP_SECRET = 'leaked-from-server';

  try {
    const service = new McpService({
      config: new DocumentMcpConfig(account, 'mcp/servers.json', {
        allowLocal: false,
      }),
      allowLocal: false,
      oauthCallback: new ExternalOAuthCallback(
        'https://loop.example.com/oauth/mcp/callback',
      ),
    });

    // Only remote servers are exposed to the cloud host.
    assert.deepEqual(
      service.view().servers.map(s => s.name),
      ['linear'],
    );

    // Adding a local command server is rejected.
    await assert.rejects(
      service.handle({
        type: 'mcp.save',
        name: 'local',
        config: {command: 'echo', args: ['hi']},
      }),
      /remote URL server/,
    );

    // Saving a remote server preserves the hidden desktop stdio server in the single document.
    await service.handle({
      type: 'mcp.save',
      name: 'remote',
      config: {
        url: 'https://mcp.example.com/mcp',
        headers: {Authorization: 'Bearer ${TEST_CLOUD_MCP_SECRET}'},
      },
    });

    assert.deepEqual(saved(account.text), ['desktopLocal', 'linear', 'remote']);
    assert.deepEqual(
      service.missingSecrets({
        url: 'https://mcp.example.com/mcp',
        headers: {Authorization: 'Bearer ${TEST_CLOUD_MCP_SECRET}'},
      }),
      ['TEST_CLOUD_MCP_SECRET'],
    );

    const catalog = service.catalog();
    assert.ok(catalog.entries.length > 0);
    assert.ok(
      catalog.entries.every(e => Boolean(e.config.url)),
      'cloud catalog must only include remote URL servers',
    );

    await service.close();
  } finally {
    if (prevEnv === undefined) delete process.env.TEST_CLOUD_MCP_SECRET;
    else process.env.TEST_CLOUD_MCP_SECRET = prevEnv;
  }
});

test('async document writes are awaited and propagate errors', async () => {
  let stored: string | undefined;
  let shouldFail = false;

  const asyncDoc: McpDocument = {
    read: () => stored,
    write: async text => {
      await Promise.resolve();
      if (shouldFail) throw new Error('db write failed');
      stored = text;
    },
  };

  const service = new McpService({
    config: new DocumentMcpConfig(asyncDoc, 'mcp/servers.json'),
  });

  await service.handle({
    type: 'mcp.save',
    name: 'linear',
    config: {url: 'https://mcp.linear.app/mcp'},
  });

  assert.deepEqual(saved(stored), ['linear']);

  shouldFail = true;
  await assert.rejects(
    service.handle({
      type: 'mcp.save',
      name: 'notion',
      config: {url: 'https://mcp.notion.com/mcp'},
    }),
    /db write failed/,
  );

  assert.deepEqual(saved(stored), ['linear']);
});

test('ExternalOAuthCallback resolves matching state and rejects unknown or error callbacks', async () => {
  const cb = new ExternalOAuthCallback(
    'https://loop.example.com/oauth/mcp/callback',
  );

  assert.equal(await cb.url(), 'https://loop.example.com/oauth/mcp/callback');

  const pending = cb.wait('state-1', 5_000);
  assert.equal(cb.receive(new URLSearchParams('state=wrong&code=x')), null);

  const ok = cb.receive(new URLSearchParams('state=state-1&code=abc123'));
  assert.equal(ok?.status, 200);
  assert.match(ok?.html ?? '', /Signed in/);
  assert.equal(await pending, 'abc123');

  const denied = assert.rejects(cb.wait('state-2', 5_000), /access_denied/);
  const errRes = cb.receive(
    new URLSearchParams('state=state-2&error=access_denied'),
  );

  assert.equal(errRes?.status, 200);
  assert.match(errRes?.html ?? '', /didn't finish/);
  await denied;

  cb.close();
});

test('document-backed MCP config rejects non-object JSON instead of crashing on null', () => {
  const account = doc();
  account.text = 'null';
  const store = new DocumentMcpConfig(account, 'mcp/servers.json');

  assert.throws(
    () =>
      store.update(servers => {
        servers.warp = {url: 'https://app.warp.dev/api/v1/mcp/factory'};
      }),
    /isn't a JSON object/,
  );
});
