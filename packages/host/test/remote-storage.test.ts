import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {decodeWire, encodeWire} from '@n8n-loop/protocol/host-api/wire';

import {MemoryBlobStore} from '../src/data/blob-store.ts';
import {memoryStorage} from '../src/data/memory-storage.ts';
import {RevConflict} from '../src/data/record.ts';
import {
  createRemoteStorage,
  dispatchStorageRpc,
  serializeStorageRpcError,
  STORAGE_RPC_PATH,
} from '../src/data/remote-storage.ts';
import type {Storage} from '../src/data/storage.ts';

function mockFetchFor(backing: Storage): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    assert.ok(url.endsWith(STORAGE_RPC_PATH));
    const auth = (init?.headers as Record<string, string>)?.authorization;

    if (auth !== 'Bearer good-token') {
      return new Response('Unauthorized', {status: 401});
    }

    const body = JSON.parse(String(init?.body)) as {
      op: string;
      args: unknown[];
    };

    try {
      const value = await dispatchStorageRpc(
        backing,
        body.op,
        decodeWire(body.args) as unknown[],
      );

      return new Response(
        JSON.stringify({ok: true, value: encodeWire(value ?? null)}),
        {status: 200, headers: {'content-type': 'application/json'}},
      );
    } catch (err) {
      return new Response(JSON.stringify(serializeStorageRpcError(err)), {
        status: 200,
        headers: {'content-type': 'application/json'},
      });
    }
  }) as typeof fetch;
}

describe('remote-storage (Cloud SQL single source of truth RPC)', () => {
  it('round-trips workspace, threadLog, documents, logs, and blobs', async () => {
    const backing: Storage = {
      ...memoryStorage(),
      blobs: new MemoryBlobStore(),
    };

    const remote = createRemoteStorage({
      serverUrl: 'https://cloud.example.com',
      token: 'good-token',
      fetch: mockFetchFor(backing),
    });

    assert.equal(remote.accountMcp, true);

    // Workspace write & load
    await remote.workspace.write({
      projects: {
        put: [{id: 'p1', name: 'Demo', rev: 1, updatedAt: 100}],
        delete: [],
      },
    });

    const projects = (await remote.workspace.load('projects')) as {
      id: string;
      name: string;
    }[];

    assert.equal(projects.length, 1);
    assert.equal(projects[0]?.name, 'Demo');

    // Documents
    await remote.documents.write('settings.json', '{"theme":"dark"}');
    assert.equal(
      await remote.documents.read('settings.json'),
      '{"theme":"dark"}',
    );

    assert.ok((await remote.documents.version('settings.json')) > 0);

    // Logs
    await remote.logs.append('usage/2026-11.jsonl', [{tokens: 42}]);
    assert.deepEqual(await remote.logs.read('usage/2026-11.jsonl'), [
      {tokens: 42},
    ]);

    assert.deepEqual(await remote.logs.streams('usage/'), [
      'usage/2026-11.jsonl',
    ]);

    // ThreadLog
    await remote.threadLog.write('t1', {
      history: [{role: 'user', content: 'hello'}],
      events: [{type: 'user', text: 'hello'} as never],
    });

    const readBack = await remote.threadLog.read('t1');
    assert.equal(readBack.history.length, 1);
    assert.equal(readBack.events.length, 1);

    // Blobs
    const bytes = new Uint8Array([1, 2, 3, 4, 255]);
    await remote.blobs!.put('threads/t1/a.bin', bytes);
    const got = await remote.blobs!.get('threads/t1/a.bin');
    assert.deepEqual(got, Buffer.from(bytes));
    assert.deepEqual(await remote.blobs!.list('threads/t1/'), [
      'threads/t1/a.bin',
    ]);

    await remote.blobs!.delete('threads/t1/a.bin');
    assert.equal(await remote.blobs!.get('threads/t1/a.bin'), undefined);
  });

  it('preserves RevConflict errors across HTTP', async () => {
    const backing = memoryStorage();
    const origWrite = backing.workspace.write.bind(backing.workspace);

    backing.workspace.write = async batch => {
      if (batch.projects?.expectedRev?.p1 === 1) {
        throw new RevConflict('projects', 'p1', 1, 2);
      }

      return origWrite(batch);
    };

    const remote = createRemoteStorage({
      serverUrl: 'https://cloud.example.com',
      token: 'good-token',
      fetch: mockFetchFor(backing),
    });

    await assert.rejects(
      () =>
        remote.workspace.write({
          projects: {
            put: [{id: 'p1', name: 'Stale', rev: 2, updatedAt: 200}],
            delete: [],
            expectedRev: {p1: 1},
          },
        }),
      (err: unknown) =>
        err instanceof RevConflict &&
        err.kind === 'projects' &&
        err.id === 'p1' &&
        err.expected === 1 &&
        err.actual === 2,
    );
  });

  it('invokes onUnauthorized on 401', async () => {
    let unauthorized = false;
    const remote = createRemoteStorage({
      serverUrl: 'https://cloud.example.com',
      token: 'bad-token',
      fetch: mockFetchFor(memoryStorage()),
      onUnauthorized: () => {
        unauthorized = true;
      },
    });

    await assert.rejects(
      () => remote.workspace.load('projects'),
      /session expired/i,
    );

    assert.equal(unauthorized, true);
  });
});
