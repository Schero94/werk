import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import {createServer, type Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, before, test} from 'node:test';

import {
  type BlobStore,
  FileBlobStore,
  flushDataDirToBlobs,
  GcsBlobStore,
  hydrateDataDirFromBlobs,
  hydrateThreadBlobs,
  MemoryBlobStore,
  normalizeBlobKey,
  PrefixedBlobStore,
} from '../src/index.ts';

function contractSuite(name: string, make: () => BlobStore) {
  test(`${name}: put, get, list, delete, deletePrefix`, async () => {
    const store = make();

    assert.equal(await store.get('threads/t1/a.txt'), undefined);

    await store.put('threads/t1/a.txt', Buffer.from('hello'), 'text/plain');
    await store.put(
      'threads/t1/previews/k1/index.html',
      Buffer.from('<p>hi</p>'),
    );

    await store.put('threads/t2/b.txt', Buffer.from('world'));
    await store.put('themes/dark.json', Buffer.from('{}'));

    assert.equal(
      (await store.get('threads/t1/a.txt'))?.toString('utf8'),
      'hello',
    );

    assert.deepEqual(await store.list('threads/t1/'), [
      'threads/t1/a.txt',
      'threads/t1/previews/k1/index.html',
    ]);

    assert.deepEqual(await store.list(''), [
      'themes/dark.json',
      'threads/t1/a.txt',
      'threads/t1/previews/k1/index.html',
      'threads/t2/b.txt',
    ]);

    await store.delete('threads/t1/a.txt');
    assert.equal(await store.get('threads/t1/a.txt'), undefined);
    // Deleting a missing key succeeds silently.
    await store.delete('threads/t1/missing.txt');

    await store.deletePrefix('threads/t1/');
    assert.deepEqual(await store.list('threads/'), ['threads/t2/b.txt']);
  });
}

test('normalizeBlobKey rejects traversal and empty keys', () => {
  assert.equal(normalizeBlobKey('/threads/a/b.png'), 'threads/a/b.png');
  assert.throws(() => normalizeBlobKey(''));
  assert.throws(() => normalizeBlobKey('../secret'));
  assert.throws(() => normalizeBlobKey('threads/../../secret'));
});

contractSuite('MemoryBlobStore', () => new MemoryBlobStore());

contractSuite('FileBlobStore', () => {
  const dir = mkdtempSync(join(tmpdir(), 'loop-blob-'));

  // Cleaned up by OS tmpdir; keep simple for synchronous factory.
  return new FileBlobStore(dir);
});

contractSuite(
  'PrefixedBlobStore',
  () =>
    new PrefixedBlobStore(new MemoryBlobStore(), 'accounts/0123456789abcdef'),
);

test('PrefixedBlobStore isolates two accounts in the same bucket', async () => {
  const root = new MemoryBlobStore();
  const a = new PrefixedBlobStore(root, 'accounts/aaaaaaaaaaaaaaaa');
  const b = new PrefixedBlobStore(root, 'accounts/bbbbbbbbbbbbbbbb');

  await a.put('threads/t1/file.txt', Buffer.from('from-a'));
  assert.equal(await b.get('threads/t1/file.txt'), undefined);
  assert.deepEqual(await b.list(''), []);
  assert.deepEqual(await a.list(''), ['threads/t1/file.txt']);
});

test('flushDataDirToBlobs and hydrateDataDirFromBlobs round-trip thread files', async () => {
  const src = mkdtempSync(join(tmpdir(), 'loop-blob-src-'));
  const dst = mkdtempSync(join(tmpdir(), 'loop-blob-dst-'));

  try {
    const srcStore = new FileBlobStore(src);
    await srcStore.put(
      'threads/t1/photo.png',
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    );

    await srcStore.put(
      'threads/t1/previews/abc/index.html',
      Buffer.from('<h1>ok</h1>'),
    );

    await srcStore.put('themes/custom.json', Buffer.from('{"name":"custom"}'));

    const remote = new MemoryBlobStore();
    const uploaded = await flushDataDirToBlobs(remote, src);
    assert.equal(uploaded, 3);

    // Default eager hydrate skips `threads/` (hydrated lazily on demand) and only pulls themes/skills/bots.
    const eager = await hydrateDataDirFromBlobs(remote, dst);
    assert.equal(eager, 1);

    const dstStore = new FileBlobStore(dst);
    assert.equal(
      (await dstStore.get('themes/custom.json'))?.toString('utf8'),
      '{"name":"custom"}',
    );

    assert.equal(
      await dstStore.get('threads/t1/previews/abc/index.html'),
      undefined,
    );

    // Lazy per-thread hydration pulls `threads/t1/` on demand.
    const lazy = await hydrateThreadBlobs(remote, dst, 't1');
    assert.equal(lazy, 2);

    assert.equal(
      (await dstStore.get('threads/t1/previews/abc/index.html'))?.toString(
        'utf8',
      ),
      '<h1>ok</h1>',
    );

    // Second hydrate skips files that already exist locally.
    assert.equal(await hydrateDataDirFromBlobs(remote, dst), 0);
    assert.equal(await hydrateThreadBlobs(remote, dst, 't1'), 0);
  } finally {
    rmSync(src, {recursive: true, force: true});
    rmSync(dst, {recursive: true, force: true});
  }
});

// Minimal fake GCS JSON API server to verify GcsBlobStore HTTP calls end to end.
let gcsServer: Server;
let gcsBase: string;
const gcsObjects = new Map<string, Buffer>();

before(async () => {
  gcsServer = createServer(async (req, res) => {
    if (req.headers.authorization !== 'Bearer test-token') {
      res.writeHead(401).end();

      return;
    }

    const url = new URL(req.url ?? '/', 'http://localhost');

    if (
      req.method === 'POST' &&
      url.pathname === '/upload/storage/v1/b/test-bucket/o'
    ) {
      const name = url.searchParams.get('name')!;
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(Buffer.from(c));
      gcsObjects.set(name, Buffer.concat(chunks));
      res
        .writeHead(200, {'content-type': 'application/json'})
        .end(JSON.stringify({name}));

      return;
    }

    if (
      req.method === 'GET' &&
      url.pathname === '/storage/v1/b/test-bucket/o'
    ) {
      const prefix = url.searchParams.get('prefix') ?? '';
      const pageToken = url.searchParams.get('pageToken');
      const pageSize = url.searchParams.get('fields')?.includes('md5Hash')
        ? 2
        : 1000;

      const all = [...gcsObjects.entries()]
        .filter(([k]) => !prefix || k.startsWith(prefix))
        .sort(([a], [b]) => {
          if (a < b) return -1;

          return a > b ? 1 : 0;
        });

      const offset = pageToken ? Number(pageToken) : 0;
      const slice = all.slice(offset, offset + pageSize);
      const nextPageToken =
        offset + pageSize < all.length ? String(offset + pageSize) : undefined;

      const items = slice.map(([name, bytes]) => ({
        name,
        size: String(bytes.byteLength),
        md5Hash: createHash('md5').update(bytes).digest('base64'),
      }));

      res
        .writeHead(200, {'content-type': 'application/json'})
        .end(JSON.stringify({items, ...(nextPageToken && {nextPageToken})}));

      return;
    }

    const objMatch = /^\/storage\/v1\/b\/test-bucket\/o\/(.+)$/.exec(
      url.pathname,
    );

    if (objMatch) {
      const name = decodeURIComponent(objMatch[1]!);

      if (req.method === 'GET') {
        const bytes = gcsObjects.get(name);

        if (!bytes) {
          res.writeHead(404).end();

          return;
        }

        res.writeHead(200).end(bytes);

        return;
      }

      if (req.method === 'DELETE') {
        if (!gcsObjects.delete(name)) {
          res.writeHead(404).end();

          return;
        }

        res.writeHead(204).end();

        return;
      }
    }

    res.writeHead(404).end();
  });

  await new Promise<void>(resolve => gcsServer.listen(0, '127.0.0.1', resolve));
  gcsBase = `http://127.0.0.1:${(gcsServer.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>(resolve => gcsServer.close(() => resolve()));
});

test('GcsBlobStore talks to the GCS JSON API', async () => {
  const gcs = new GcsBlobStore({
    bucket: 'test-bucket',
    apiBaseUrl: gcsBase,
    getAccessToken: async () => 'test-token',
  });

  assert.equal(await gcs.get('threads/t1/missing.txt'), undefined);
  await gcs.put('threads/t1/a.txt', Buffer.from('cloud-bytes'), 'text/plain');
  await gcs.put('threads/t1/sub/b.txt', Buffer.from('nested'));
  assert.equal(
    (await gcs.get('threads/t1/a.txt'))?.toString('utf8'),
    'cloud-bytes',
  );

  assert.deepEqual(await gcs.list('threads/t1/'), [
    'threads/t1/a.txt',
    'threads/t1/sub/b.txt',
  ]);

  await gcs.deletePrefix('threads/t1/');
  assert.deepEqual(await gcs.list('threads/t1/'), []);
});

test('GcsBlobStore.listMeta returns size and hex md5 across pages, and PrefixedBlobStore forwards it', async () => {
  const gcs = new GcsBlobStore({
    bucket: 'test-bucket',
    apiBaseUrl: gcsBase,
    getAccessToken: async () => 'test-token',
  });

  const acct = new PrefixedBlobStore(gcs, 'accounts/acct-meta-1');
  await acct.put('threads/t1/a.txt', Buffer.from('alpha'));
  await acct.put('threads/t1/b.txt', Buffer.from('bravo-longer'));
  await acct.put('threads/t1/c.txt', Buffer.from('charlie'));

  try {
    const metas = await acct.listMeta?.('threads/t1/');
    assert.ok(metas);
    assert.deepEqual(metas, [
      {
        key: 'threads/t1/a.txt',
        size: 5,
        md5: createHash('md5').update('alpha').digest('hex'),
      },
      {
        key: 'threads/t1/b.txt',
        size: 12,
        md5: createHash('md5').update('bravo-longer').digest('hex'),
      },
      {
        key: 'threads/t1/c.txt',
        size: 7,
        md5: createHash('md5').update('charlie').digest('hex'),
      },
    ]);
  } finally {
    await acct.deletePrefix('threads/');
  }

  // PrefixedBlobStore leaves listMeta undefined when the inner store doesn't implement it.
  const noMetaInner: BlobStore = {
    get: async () => undefined,
    put: async () => {},
    delete: async () => {},
    list: async () => [],
    deletePrefix: async () => {},
  };

  const wrappedNoMeta = new PrefixedBlobStore(noMetaInner, 'accounts/a1');
  assert.equal(wrappedNoMeta.listMeta, undefined);
});
