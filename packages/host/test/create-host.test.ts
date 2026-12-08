import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {connectInMemory, createHost} from '../src/index.ts';
import {testEnv} from './host-env.ts';

test('createHost serves the portable contract through the memory transport, with no Electron', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'rokura-create-host-'));
  const project = join(dataDir, 'project');
  mkdirSync(project);

  const host = await createHost({env: testEnv(dataDir), loadCatalog: false});
  const client = connectInMemory(
    host.dispatcher(() => ({}) as never),
    host.events,
    {remote: true},
  );

  const settings = await client.invoke('getSettings');
  assert.ok(settings);

  await client.invoke('createProject', {
    name: 'demo',
    sources: [{kind: 'folder', path: project}],
  });

  const workspace = await client.invoke('getWorkspace');
  assert.ok(workspace.projects.some(p => p.name === 'demo'));

  client.close();
  await host.dispose(100);
});

test('createHost dispose always closes storage even when MCP teardown hangs', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'rokura-create-host-dispose-'));
  let storageClosed = false;

  const host = await createHost({
    env: testEnv(dataDir),
    loadCatalog: false,
    storage: {
      close: async () => {
        storageClosed = true;
      },
    },
  });

  // Simulate a hung MCP server close that never resolves.
  host.context.mcp.close = () => new Promise<void>(() => {});

  const started = Date.now();
  await host.dispose(50);
  const elapsed = Date.now() - started;

  assert.equal(storageClosed, true);
  assert.ok(elapsed < 1_500, `dispose took too long: ${elapsed}ms`);
});
