import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import type {SessionInfo} from '@n8n-loop/protocol/host-api/types';
import {LocalSandbox} from '@n8n-loop/sandbox';

import {fileStorage} from '../src/data/file-storage.ts';
import {
  DATABASE_DIR,
  databaseInUse,
  dataState,
  openStorage,
} from '../src/data/pg/open-storage.ts';
import type {Storage} from '../src/data/storage.ts';
import {connectInMemory, createHost, type Host} from '../src/index.ts';
import {testEnv} from './host-env.ts';

/** A model that answers `reply`, so a turn ends on its own. */
function fakeRuntime(host: Host, work: string, reply: string): void {
  host.context.runtime = () =>
    ({
      model: {
        specificationVersion: 'v4',
        provider: 'fake',
        modelId: 'fake',
        supportedUrls: {},
        doGenerate: async () => {
          throw new Error('unused');
        },
        doStream: async () => ({
          stream: new ReadableStream({
            start(c) {
              c.enqueue({type: 'text-start', id: 't'});
              c.enqueue({type: 'text-delta', id: 't', delta: reply});
              c.enqueue({type: 'text-end', id: 't'});
              c.enqueue({
                type: 'finish',
                usage: {
                  inputTokens: {
                    total: 1,
                    noCache: 1,
                    cacheRead: 0,
                    cacheWrite: 0,
                  },
                  outputTokens: {total: 1, text: 1, reasoning: 0},
                },
                finishReason: {unified: 'stop', raw: 'stop'},
              });

              c.close();
            },
          }),
        }),
      },
      sandbox: new LocalSandbox({root: work, isolation: 'none'}),
      inputs: {image: true, pdf: false},
      label: 'fake',
    }) as never;
}

/** Runs one turn in a new thread of the first project (made when there's none) and gives the thread's id. */
async function turn(
  dataDir: string,
  storage: Storage,
  work: string,
  text: string,
  change?: (host: Host) => void,
): Promise<{threadId: string; host: Host}> {
  const host = await createHost({
    env: testEnv(dataDir),
    loadCatalog: false,
    storage,
  });

  fakeRuntime(host, work, `re: ${text}`);
  const client = connectInMemory(
    host.dispatcher(() => ({}) as never),
    host.events,
  );

  if (host.context.store.projects.length === 0)
    await client.invoke('createProject', {
      name: 'demo',
      sources: [{kind: 'folder', path: work}],
    });
  else await client.invoke('newThread', host.context.store.projects[0]!.id);

  const finished = new Promise<void>(resolve =>
    client.on('event', e => {
      if (e.type === 'turn.finished') resolve();
    }),
  );

  await client.invoke('sendMessage', {text, attachments: []});
  await finished;
  const threadId = ((await client.invoke('getSession')) as SessionInfo)
    .threadId!;

  change?.(host);
  client.close();
  await host.dispose(1000);

  return {threadId, host};
}

/** What a host on `storage` sees of a thread: the text of its user messages and replies. */
async function said(dataDir: string, storage: Storage, threadId: string) {
  const host = await createHost({
    env: testEnv(dataDir),
    loadCatalog: false,
    storage,
  });

  const client = connectInMemory(
    host.dispatcher(() => ({}) as never),
    host.events,
  );

  await client.invoke('openThread', threadId);
  const session = (await client.invoke('getSession')) as SessionInfo;
  const policy = host.context.settings.policy;
  client.close();
  await host.dispose(1000);

  return {
    policy,
    finished: session.events.filter(e => e.type === 'turn.finished').length,
    text: JSON.stringify(session.events),
  };
}

// Turning the flag on copies the files in and leaves them; turning it off copies everything back, newer work included.
test('the database flag copies files in, keeps them, and copies the newer data back out', async () => {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'rokura-pg-')));
  const work = join(dataDir, 'project');
  mkdirSync(work);

  const onFiles = await openStorage(dataDir, false);
  assert.equal(onFiles.backend, 'files');
  assert.equal(onFiles.copied, undefined, 'nothing to copy back');
  const before = await turn(dataDir, onFiles.storage, work, 'first on files');
  const workspaceFile = readFileSync(join(dataDir, 'workspace.json'), 'utf8');
  const threadFile = readFileSync(
    join(dataDir, 'threads', `${before.threadId}.json`),
    'utf8',
  );

  // On: everything comes across, and the files stay exactly as they were.
  const onDb = await openStorage(dataDir, true);
  assert.equal(onDb.backend, 'database');
  assert.equal(onDb.copied?.direction, 'files → database');
  assert.ok(onDb.copied.count.records > 0 && onDb.copied.count.threads === 1);
  assert.ok(databaseInUse(dataDir));
  const seen = await said(dataDir, onDb.storage, before.threadId);
  assert.equal(seen.finished, 1);
  assert.match(seen.text, /re: first on files/);

  // The host closed the database on dispose; open it again as the next launch would, with nothing to copy.
  const next = await openStorage(dataDir, true);
  assert.equal(next.copied, undefined, 'already in use: no copy');
  const during = await turn(
    dataDir,
    next.storage,
    work,
    'second on database',
    host => host.context.settings.update({policy: 'ask'}),
  );

  assert.equal(
    readFileSync(join(dataDir, 'workspace.json'), 'utf8'),
    workspaceFile,
    'files kept as they were',
  );

  assert.equal(
    readFileSync(join(dataDir, 'threads', `${before.threadId}.json`), 'utf8'),
    threadFile,
  );

  assert.ok(
    !existsSync(join(dataDir, 'threads', `${during.threadId}.json`)),
    'new work is only in the database',
  );

  // Main reads feature flags from settings.json before any host starts, so that one document is kept as a file too.
  assert.match(
    readFileSync(join(dataDir, 'settings.json'), 'utf8'),
    /"policy": ?"ask"/,
  );

  // Off: the newer data goes back into the files, and the database stays where it was.
  const back = await openStorage(dataDir, false);
  assert.equal(back.backend, 'files');
  assert.equal(back.copied?.direction, 'database → files');
  assert.ok(!databaseInUse(dataDir));
  assert.ok(
    existsSync(join(dataDir, DATABASE_DIR)),
    'the database is kept for next time',
  );

  const onFilesAgain = await said(dataDir, back.storage, during.threadId);
  assert.equal(onFilesAgain.policy, 'ask');
  assert.match(onFilesAgain.text, /re: second on database/);
  assert.match(
    (await said(dataDir, back.storage, before.threadId)).text,
    /re: first on files/,
  );
});

// An older version of the app knows nothing of the database and keeps writing files; those are then the newest data.
test('files written after the database took over win, and the old database is set aside', async () => {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'rokura-pg-newer-')));
  const work = join(dataDir, 'project');
  mkdirSync(work);

  const first = await openStorage(dataDir, true);
  const inDb = await turn(dataDir, first.storage, work, 'in the database');
  assert.equal(dataState(dataDir), 'database');

  // An app on files (as an older version would) runs a turn without copying the database back.
  const older = await turn(dataDir, fileStorage(dataDir), work, 'older app');
  assert.equal(dataState(dataDir), 'files-newer');
  assert.ok(
    !databaseInUse(dataDir),
    'main must not copy the database over them',
  );

  const on = await openStorage(dataDir, true);
  assert.equal(on.copied?.direction, 'files → database');
  assert.ok(existsSync(join(dataDir, DATABASE_DIR, 'pg-set-aside')));
  assert.match(
    (await said(dataDir, on.storage, older.threadId)).text,
    /re: older app/,
  );

  const reopened = await openStorage(dataDir, true);
  const host = await createHost({
    env: testEnv(dataDir),
    loadCatalog: false,
    storage: reopened.storage,
  });

  const has = host.context.store.threads.some(t => t.id === inDb.threadId);
  await host.dispose(1000);
  assert.equal(has, false, 'only what the files had');
  assert.equal(dataState(dataDir), 'database');

  // Off while the files are newer: they're kept, not overwritten.
  await turn(dataDir, fileStorage(dataDir), work, 'older again');
  const off = await openStorage(dataDir, false);
  assert.equal(off.copied, undefined);
  assert.equal(dataState(dataDir), 'files');
});

// Marks written before they noted the files held only the time of the copy.
test('an old in-use mark counts files changed after its time as newer', async () => {
  const dataDir = realpathSync(
    mkdtempSync(join(tmpdir(), 'rokura-pg-oldmark-')),
  );

  mkdirSync(join(dataDir, DATABASE_DIR));
  writeFileSync(join(dataDir, 'workspace.json'), '{}');
  writeFileSync(
    join(dataDir, DATABASE_DIR, 'in-use'),
    '2026-11-22T20:53:23.086Z\n',
  );

  utimesSync(
    join(dataDir, 'workspace.json'),
    new Date('2026-11-22T20:00:00Z'),
    new Date('2026-11-22T20:00:00Z'),
  );

  assert.equal(dataState(dataDir), 'database');
  utimesSync(
    join(dataDir, 'workspace.json'),
    new Date('2026-11-22T21:08:00Z'),
    new Date('2026-11-22T21:08:00Z'),
  );

  assert.equal(dataState(dataDir), 'files-newer');
});

// The files are the data while the flag is off, so turning it on again starts from them, not the database's old copy.
test('turning the database on again starts from the files, not what the database had', async () => {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'rokura-pg-again-')));
  const work = join(dataDir, 'project');
  mkdirSync(work);

  const first = await openStorage(dataDir, true);
  const inDb = await turn(dataDir, first.storage, work, 'in the database');
  const off = await openStorage(dataDir, false);
  // Deleted while on files: the database still has it, but mustn't bring it back.
  const onFiles = await createHost({
    env: testEnv(dataDir),
    loadCatalog: false,
    storage: off.storage,
  });

  const client = connectInMemory(
    onFiles.dispatcher(() => ({}) as never),
    onFiles.events,
  );

  assert.ok(onFiles.context.store.threads.some(t => t.id === inDb.threadId));
  await client.invoke('deleteThread', inDb.threadId);
  client.close();
  await onFiles.dispose(1000);

  const on = await openStorage(dataDir, true);
  assert.equal(on.copied?.direction, 'files → database');
  const host = await createHost({
    env: testEnv(dataDir),
    loadCatalog: false,
    storage: on.storage,
  });

  const has = host.context.store.threads.some(t => t.id === inDb.threadId);
  await host.dispose(1000);
  assert.equal(has, false, 'the deleted thread stays deleted');
});
