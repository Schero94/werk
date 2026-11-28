import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {
  DocumentMcpConfig,
  ExternalOAuthCallback,
  FileMcpConfig,
  McpService,
  type McpDocument,
  SplitMcpConfig,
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

// Servers reached by URL follow the account; servers that run a command stay with the computer that runs them.
test('remote servers are kept with the account and command servers in this computer’s file', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-mcp-split-'));
  const file = path.join(dir, 'mcp.json');
  writeFileSync(
    file,
    JSON.stringify({
      other: 'kept',
      mcpServers: {
        local: {command: 'node', args: ['server.mjs']},
        linear: {url: 'https://mcp.linear.app/mcp'},
      },
    }),
  );

  const account = doc();
  const service = new McpService({
    config: new SplitMcpConfig(account, new FileMcpConfig(file)),
  });

  // Saving anything puts each server where it belongs.
  await service.handle({
    type: 'mcp.save',
    name: 'notion',
    config: {url: 'https://mcp.notion.com/mcp'},
  });

  assert.deepEqual(saved(account.text), ['linear', 'notion']);
  assert.deepEqual(saved(readFileSync(file, 'utf8')), ['local']);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).other, 'kept');
  assert.deepEqual(
    service
      .view()
      .servers.map(s => s.name)
      .sort(),
    ['linear', 'local', 'notion'],
  );

  // A server that turns into a command moves to the computer, and back.
  await service.handle({
    type: 'mcp.save',
    name: 'notion',
    config: {command: 'npx', args: ['notion-mcp']},
  });

  assert.deepEqual(saved(account.text), ['linear']);
  assert.deepEqual(saved(readFileSync(file, 'utf8')), ['local', 'notion']);

  await service.handle({
    type: 'mcp.setDisabled',
    name: 'linear',
    disabled: true,
  });

  await service.handle({type: 'mcp.remove', name: 'local'});
  assert.equal(
    (JSON.parse(account.text!) as {mcpServers: {linear: {disabled?: boolean}}})
      .mcpServers.linear.disabled,
    true,
  );

  assert.deepEqual(saved(readFileSync(file, 'utf8')), ['notion']);
});

test('the account’s half is left as it was when this computer’s file can’t be read', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-mcp-split-'));
  const file = path.join(dir, 'mcp.json');
  writeFileSync(file, '{not json');
  const account = doc();
  account.text = JSON.stringify({
    mcpServers: {linear: {url: 'https://mcp.linear.app/mcp'}},
  });

  const before = account.text;
  const split = new SplitMcpConfig(account, new FileMcpConfig(file));

  assert.throws(() =>
    split.update(servers => {
      servers.notion = {url: 'https://mcp.notion.com/mcp'};
    }),
  );

  assert.equal(account.text, before);
  assert.deepEqual(Object.keys(split.read().servers), ['linear']);
  assert.match(split.read().error ?? '', /JSON/);
});

test('cloud-only MCP stores only remote URL servers, hides process.env secrets, and filters local catalog entries', async () => {
  const account = doc();
  const prevEnv = process.env.TEST_CLOUD_MCP_SECRET;
  process.env.TEST_CLOUD_MCP_SECRET = 'leaked-from-server';

  try {
    const service = new McpService({
      config: new DocumentMcpConfig(account, 'account'),
      allowLocal: false,
      oauthCallback: new ExternalOAuthCallback(
        'https://loop.example.com/oauth/mcp/callback',
      ),
    });

    await assert.rejects(
      service.handle({
        type: 'mcp.save',
        name: 'local',
        config: {command: 'echo', args: ['hi']},
      }),
      /remote URL server/,
    );

    await service.handle({
      type: 'mcp.save',
      name: 'remote',
      config: {
        url: 'https://mcp.example.com/mcp',
        headers: {Authorization: 'Bearer ${TEST_CLOUD_MCP_SECRET}'},
      },
    });

    assert.deepEqual(saved(account.text), ['remote']);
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
