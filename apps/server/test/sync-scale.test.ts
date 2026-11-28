import assert from 'node:assert/strict';
import {createHash, randomBytes} from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';
import {gzipSync} from 'node:zlib';

import {
  buildSyncManifest,
  diffSyncManifests,
  exportSyncMeta,
  importSyncMeta,
  importSyncThreadBatch,
  listDataDirBlobManifest,
  MemoryBlobStore,
  openStorage,
  readSyncBlob,
  type SyncManifest,
  type SyncMeta,
  type SyncThreadBatch,
  writeSyncBlob,
} from '@n8n-loop/host';

import {createCloudServer} from '../src/server.ts';

const PG_URL = process.env.LOOP_TEST_PG_URL;

async function signInLocal(base: string, email: string): Promise<string> {
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  const start = await fetch(
    `${base}/auth/start?${new URLSearchParams({redirect: '/', challenge, device: 'Scale'})}`,
  );

  const state = /name="state" value="([^"]+)"/.exec(await start.text())![1]!;
  const back = await fetch(`${base}/auth/local`, {
    method: 'POST',
    body: new URLSearchParams({state, email, name: 'Scale'}),
    redirect: 'manual',
  });

  assert.equal(back.status, 302);
  const code = new URL(back.headers.get('location')!, base).searchParams.get(
    'code',
  )!;

  const tokenRes = await fetch(`${base}/auth/token`, {
    method: 'POST',
    headers: {'content-type': 'application/json'},
    body: JSON.stringify({code, verifier}),
  });

  assert.equal(tokenRes.status, 200);
  const {token} = (await tokenRes.json()) as {token: string};

  return token;
}

test(
  'chunked /api/sync/* handles 1,000 threads, incremental resume, and multi-MB blobs end to end',
  {skip: !PG_URL},
  async () => {
    const dir = mkdtempSync(join(tmpdir(), 'rokura-sync-scale-'));
    const localDir = join(dir, 'local');
    const restoredDir = join(dir, 'restored');
    const serverDir = join(dir, 'server');
    const dataSchema = `sync_scale_${Date.now().toString(36)}`;
    const blobs = new MemoryBlobStore();

    mkdirSync(localDir, {recursive: true});
    mkdirSync(restoredDir, {recursive: true});
    mkdirSync(serverDir, {recursive: true});

    const srv = await createCloudServer(
      {
        databaseUrl: PG_URL!,
        dataSchema,
        publicUrl: 'http://localhost:1',
        dataDir: serverDir,
        secretKey: randomBytes(32).toString('base64'),
      },
      {loadCatalog: false, blobs},
    );

    try {
      await new Promise<void>(resolve =>
        srv.http.listen(0, '127.0.0.1', resolve),
      );

      const port = (srv.http.address() as AddressInfo).port;
      const base = `http://127.0.0.1:${port}`;
      const token = await signInLocal(base, `scale-${Date.now()}@n8n.io`);
      const auth = {authorization: `Bearer ${token}`};

      // 1. Seed a heavy local PGlite database: 1,000 threads (including 3 large ~120 KB threads) + 3 blobs (including a 1.5 MB binary).
      const THREAD_COUNT = 1000;
      const localOpen = await openStorage(localDir, true);
      const local = localOpen.storage;
      const tSeed = performance.now();

      try {
        const projects = [
          {
            id: 'p1',
            name: 'rokura',
            sources: [
              {
                id: 's1',
                kind: 'folder',
                name: 'rokura',
                path: '/tmp/rokura',
                remote: 'https://github.com/n8n-io/rokura.git',
              },
            ],
          },
        ];

        const threadsMeta: Array<{
          id: string;
          title: string;
          projectId: string;
          updatedAt: number;
        }> = [];

        const bigPayload = 'x'.repeat(60_000);

        for (let i = 0; i < THREAD_COUNT; i++) {
          const id = `thread-${String(i).padStart(4, '0')}`;
          const isLarge = i < 3;
          threadsMeta.push({
            id,
            title: `Thread ${i}`,
            projectId: 'p1',
            updatedAt: 1_700_000_000_000 + i,
          });

          await local.threadLog.write(id, {
            history: [
              {
                role: 'user',
                content: isLarge
                  ? `Large prompt ${i}: ${bigPayload}`
                  : `Prompt ${i}`,
              },
              {
                role: 'assistant',
                content: isLarge
                  ? `Large reply ${i}: ${bigPayload}`
                  : `Reply ${i}`,
              },
            ],
            events: [{type: 'turn_done', seq: i} as never],
          });
        }

        await local.workspace.write({
          projects: {
            put: projects,
            delete: [],
            order: ['p1'],
          },
          threads: {
            put: threadsMeta,
            delete: [],
            order: threadsMeta.map(t => t.id),
          },
        });

        await local.documents.write(
          'settings.json',
          JSON.stringify({theme: 'n8n'}),
        );

        // Seed blobs on disk (theme + 2 thread attachments including a 1.5 MB binary).
        mkdirSync(join(localDir, 'themes'), {recursive: true});
        writeFileSync(
          join(localDir, 'themes', 'custom.json'),
          '{"name":"pro"}',
        );

        const bigBlob = Buffer.alloc(1_500_000, 0x42);
        mkdirSync(join(localDir, 'threads', 'thread-0000'), {recursive: true});
        writeFileSync(
          join(localDir, 'threads', 'thread-0000', 'big.bin'),
          bigBlob,
        );

        writeFileSync(
          join(localDir, 'threads', 'thread-0000', 'note.txt'),
          'hello-heavy-user',
        );

        const seedMs = Math.round(performance.now() - tSeed);

        // 2. Chunked upload via /api/sync/* (manifest -> batches -> blobs -> meta).
        const tUpload = performance.now();
        const remoteManifestRes = await fetch(`${base}/api/sync/manifest`, {
          headers: auth,
        });

        assert.equal(remoteManifestRes.status, 200);
        const remoteManifest = (await remoteManifestRes.json()) as SyncManifest;
        assert.equal(Object.keys(remoteManifest.threads).length, 0);

        const localManifest = await buildSyncManifest(local, {
          dataDir: localDir,
        });

        assert.equal(Object.keys(localManifest.threads).length, THREAD_COUNT);
        assert.equal(Object.keys(localManifest.blobs).length, 3);

        const diff = diffSyncManifests(localManifest, remoteManifest, 'merge');
        assert.equal(diff.threadIds.length, THREAD_COUNT);
        assert.equal(diff.blobKeys.length, 3);

        // Upload threads in ~1.5 MB batches, gzipped, checking batch count > 1.
        let batchCount = 0;
        let currentBatch: SyncThreadBatch['threads'] = {};
        let currentBytes = 0;

        const flushBatch = async () => {
          const ids = Object.keys(currentBatch);
          if (ids.length === 0) return;
          const gz = gzipSync(
            Buffer.from(
              JSON.stringify({
                version: 1,
                mode: 'merge',
                threads: currentBatch,
              }),
              'utf8',
            ),
          );

          const res = await fetch(`${base}/api/sync/threads`, {
            method: 'POST',
            headers: {
              ...auth,
              'content-type': 'application/json',
              'content-encoding': 'gzip',
            },
            body: gz,
          });

          assert.equal(res.status, 200);
          batchCount++;
          currentBatch = {};
          currentBytes = 0;
        };

        for (const id of diff.threadIds) {
          const data = await local.threadLog.read(id);
          const bytes = Buffer.byteLength(JSON.stringify(data), 'utf8');

          if (currentBytes > 0 && currentBytes + bytes > 400_000) {
            await flushBatch();
          }

          currentBatch[id] = data;
          currentBytes += bytes;
        }

        await flushBatch();
        assert.ok(
          batchCount >= 2,
          `expected multiple batches, got ${batchCount}`,
        );

        // Upload blobs as raw binary.
        for (const key of diff.blobKeys) {
          const bytes = await readSyncBlob(key, {dataDir: localDir});
          assert.ok(bytes);
          const res = await fetch(
            `${base}/api/sync/blob?key=${encodeURIComponent(key)}`,
            {
              method: 'PUT',
              headers: {
                ...auth,
                'content-type': 'application/octet-stream',
              },
              body: bytes,
            },
          );

          assert.equal(res.status, 200);
        }

        // Upload meta last so workspace pointers only commit after threads & blobs exist.
        const meta = await exportSyncMeta(local);
        const metaRes = await fetch(`${base}/api/sync/meta`, {
          method: 'POST',
          headers: {
            ...auth,
            'content-type': 'application/json',
            'content-encoding': 'gzip',
          },
          body: gzipSync(
            Buffer.from(JSON.stringify({...meta, mode: 'merge'}), 'utf8'),
          ),
        });

        assert.equal(metaRes.status, 200);
        const uploadMs = Math.round(performance.now() - tUpload);

        // 3. Verify incremental manifest diff is now 0 threads & 0 blobs (resume / no-op re-sync).
        const afterManifestRes = await fetch(`${base}/api/sync/manifest`, {
          headers: auth,
        });

        const afterManifest = (await afterManifestRes.json()) as SyncManifest;
        assert.equal(Object.keys(afterManifest.threads).length, THREAD_COUNT);
        assert.equal(Object.keys(afterManifest.blobs).length, 3);

        const noopDiff = diffSyncManifests(
          localManifest,
          afterManifest,
          'merge',
        );

        assert.equal(noopDiff.threadIds.length, 0);
        assert.equal(noopDiff.blobKeys.length, 0);

        // 4. Incremental download into a fresh local PGlite (simulating sign-out copy-down).
        const tDownload = performance.now();
        const restoredOpen = await openStorage(restoredDir, true);
        const restored = restoredOpen.storage;

        try {
          const restoredManifest = await buildSyncManifest(restored, {
            dataDir: restoredDir,
          });

          const downDiff = diffSyncManifests(
            afterManifest,
            restoredManifest,
            'replace',
          );

          assert.equal(downDiff.threadIds.length, THREAD_COUNT);
          assert.equal(downDiff.blobKeys.length, 3);

          // Fetch threads in batches of 200 IDs.
          for (let i = 0; i < downDiff.threadIds.length; i += 200) {
            const slice = downDiff.threadIds.slice(i, i + 200);
            const res = await fetch(`${base}/api/sync/threads/fetch`, {
              method: 'POST',
              headers: {...auth, 'content-type': 'application/json'},
              body: JSON.stringify({ids: slice}),
            });

            assert.equal(res.status, 200);
            const batch = (await res.json()) as {
              version: 1;
              threads: SyncThreadBatch['threads'];
            };

            await importSyncThreadBatch(restored, {
              version: 1,
              mode: 'replace',
              threads: batch.threads,
            });
          }

          // Fetch blobs.
          for (const key of downDiff.blobKeys) {
            const res = await fetch(
              `${base}/api/sync/blob?key=${encodeURIComponent(key)}`,
              {headers: auth},
            );

            assert.equal(res.status, 200);
            const bytes = new Uint8Array(await res.arrayBuffer());
            await writeSyncBlob(key, bytes, {dataDir: restoredDir});
          }

          // Fetch meta.
          const downMetaRes = await fetch(`${base}/api/sync/meta`, {
            headers: auth,
          });

          assert.equal(downMetaRes.status, 200);
          const downMeta = (await downMetaRes.json()) as SyncMeta;
          await importSyncMeta(restored, downMeta, 'replace');

          const downloadMs = Math.round(performance.now() - tDownload);

          // Verify counts and binary integrity.
          const restoredManifestAfter = await buildSyncManifest(restored, {
            dataDir: restoredDir,
          });

          assert.equal(
            Object.keys(restoredManifestAfter.threads).length,
            THREAD_COUNT,
          );

          const restoredThreads = await restored.workspace.load('threads');
          assert.equal(restoredThreads.length, THREAD_COUNT);
          assert.equal(
            readFileSync(join(restoredDir, 'threads', 'thread-0000', 'big.bin'))
              .byteLength,
            1_500_000,
          );

          assert.equal(
            Object.keys(await listDataDirBlobManifest(restoredDir)).length,
            3,
          );

          console.log(
            `[sync-scale] ${THREAD_COUNT} threads + 1.5MB blob: seed=${seedMs}ms upload=${uploadMs}ms (${batchCount} batches) download=${downloadMs}ms`,
          );
        } finally {
          await restored.close?.();
        }
      } finally {
        await local.close?.();
      }
    } finally {
      await srv.close();
      rmSync(dir, {recursive: true, force: true});
    }
  },
);
