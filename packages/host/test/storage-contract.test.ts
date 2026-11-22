import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {describe, test} from 'node:test';

import {DataStore} from '../src/data/data-store.ts';
import {fileStorage} from '../src/data/file-storage.ts';
import {memoryStorage} from '../src/data/memory-storage.ts';
import {migrate} from '../src/data/pg/migrations.ts';
import {pgStorage} from '../src/data/pg/pg-storage.ts';
import {openPglite} from '../src/data/pg/sql.ts';
import type {Storage} from '../src/data/storage.ts';

/**
 * What every backend must do, run against each: files (what the app has always kept), memory (the reference) and,
 * from Phase 3, PGlite. `reopen` gives the same data as a fresh start would see it.
 */
interface Backend {
  name: string;
  open(): Promise<{storage: Storage; reopen(): Storage}>;
}

const backends: Backend[] = [
  {
    name: 'files',
    async open() {
      const dir = mkdtempSync(join(tmpdir(), 'rokura-contract-'));

      return {storage: fileStorage(dir), reopen: () => fileStorage(dir)};
    },
  },
  {
    name: 'memory',
    async open() {
      const storage = memoryStorage();

      return {storage, reopen: () => storage};
    },
  },
  {
    name: 'postgres',
    async open() {
      const sql = await openPglite();
      migrate(sql);

      // A fresh start has none of the last one's caches; the rows are all it gets.
      return {storage: pgStorage(sql), reopen: () => pgStorage(sql)};
    },
  },
];

const project = (id: string, name = id) => ({
  id,
  name,
  sources: [],
  createdAt: 1,
  rev: 1,
  savedAt: 1,
  accountId: 'local',
});

const thread = (id: string, projectId: string) => ({
  id,
  projectId,
  title: id,
  createdAt: 1,
  updatedAt: 1,
  rev: 1,
  savedAt: 1,
  accountId: 'local',
});

const ids = (rows: unknown[]) => rows.map(r => (r as {id: string}).id);

for (const backend of backends)
  describe(`storage contract: ${backend.name}`, () => {
    test('records: put, replace, delete and order survive a fresh start', async () => {
      const {storage, reopen} = await backend.open();
      assert.deepEqual(storage.workspace.load('projects'), []);

      storage.workspace.write({
        projects: {put: [project('a'), project('b'), project('c')], delete: []},
        threads: {put: [thread('t1', 'a')], delete: []},
      });

      storage.workspace.write({
        projects: {
          put: [project('b', 'renamed')],
          delete: ['a'],
          order: ['c', 'b'],
        },
      });

      const again = reopen().workspace;
      assert.deepEqual(ids(again.load('projects')), ['c', 'b']);
      const b = again.load('projects')[1] as ReturnType<typeof project>;
      assert.equal(b.name, 'renamed');
      assert.equal(b.rev, 1, 'meta is kept as given');
      assert.equal(b.accountId, 'local');
      assert.deepEqual(ids(again.load('threads')), ['t1']);
    });

    test('records: new rows go last without an order, and what was loaded is a copy', async () => {
      const {storage} = await backend.open();
      storage.workspace.write({
        projects: {put: [project('a'), project('b')], delete: []},
      });

      storage.workspace.write({projects: {put: [project('c')], delete: []}});
      assert.deepEqual(ids(storage.workspace.load('projects')), [
        'a',
        'b',
        'c',
      ]);

      const loaded = storage.workspace.load('projects') as {name: string}[];
      loaded[0]!.name = 'changed by a caller';
      assert.equal(
        (storage.workspace.load('projects')[0] as {name: string}).name,
        'a',
      );
    });

    test('records: a data store on the backend gives revisions and saves only what changed', async () => {
      const {storage, reopen} = await backend.open();
      const store = new DataStore(storage.workspace, [
        {kind: 'projects', scope: 'account'},
      ]);

      const rows = store.records<{id: string; name: string; rev?: number}>(
        'projects',
      );

      rows.push({id: 'x', name: 'Digest'});
      assert.equal(store.commit().length, 1);
      assert.equal(store.commit().length, 0, 'nothing changed');
      rows[0]!.name = 'Daily digest';
      assert.deepEqual(
        store.commit().map(c => c.rev),
        [2],
      );

      const loaded = reopen().workspace.load('projects') as {
        name: string;
        rev: number;
      }[];

      assert.equal(loaded[0]!.name, 'Daily digest');
      assert.equal(loaded[0]!.rev, 2);
    });

    test('documents: read, write, version, and setting aside', async () => {
      const {storage, reopen} = await backend.open();
      const docs = storage.documents;
      assert.equal(docs.read('memory/memory.json'), undefined);
      assert.equal(docs.version('memory/memory.json'), 0);

      docs.write('memory/memory.json', '{"a":1}');
      const v1 = docs.version('memory/memory.json');
      assert.notEqual(v1, 0);
      docs.write('memory/memory.json', '{"a":2}');
      assert.notEqual(docs.version('memory/memory.json'), v1);
      assert.equal(reopen().documents.read('memory/memory.json'), '{"a":2}');

      docs.setAside('memory/memory.json', 'test');
      assert.equal(docs.read('memory/memory.json'), undefined);
    });

    test('logs: append in order, replace, and list streams by prefix', async () => {
      const {storage, reopen} = await backend.open();
      const logs = storage.logs;
      assert.deepEqual(logs.read('usage/2026-11.jsonl'), []);

      logs.append('usage/2026-11.jsonl', [{n: 1}, {n: 2}]);
      logs.append('usage/2026-11.jsonl', [{n: 3}]);
      logs.append('usage/2026-10.jsonl', [{n: 0}]);
      logs.append('memory/history.jsonl', [{n: 9}]);
      assert.deepEqual(reopen().logs.read('usage/2026-11.jsonl'), [
        {n: 1},
        {n: 2},
        {n: 3},
      ]);

      assert.deepEqual(logs.streams('usage/'), [
        'usage/2026-10.jsonl',
        'usage/2026-11.jsonl',
      ]);

      logs.replace('usage/2026-11.jsonl', [{n: 3}]);
      assert.deepEqual(reopen().logs.read('usage/2026-11.jsonl'), [{n: 3}]);
    });

    test('thread log: conversation, journal, versions and removal', async () => {
      const {storage, reopen} = await backend.open();
      const log = storage.threadLog;
      assert.deepEqual(log.read('t'), {history: [], events: []});
      assert.equal(log.version('t'), 0);

      log.write('t', {history: [], events: [{type: 'x'} as never]});
      const v = log.version('t');
      const ev = log.eventsVersion('t');
      log.appendJournal('t', {seq: 1} as never);
      assert.notEqual(
        log.eventsVersion('t'),
        ev,
        'a journal entry changes the events version',
      );

      assert.equal(reopen().threadLog.journal('t').length, 1);
      assert.ok(log.size('t') > 0);

      log.clearJournal('t');
      assert.deepEqual(log.journal('t'), []);
      assert.equal(log.version('t'), v);
      assert.equal(reopen().threadLog.read('t').events.length, 1);

      log.remove('t');
      assert.equal(reopen().threadLog.read('t').events.length, 0);
    });

    test('thread log: a longer conversation, changed at the end or in the middle, reads back as written', async () => {
      const {storage, reopen} = await backend.open();
      const log = storage.threadLog;
      const events = (n: number, tag = '') =>
        Array.from({length: n}, (_, i) => ({
          type: 'turn.started',
          seq: i + 1,
          tag: `${tag}${i}`,
        })) as never[];

      log.write('t', {history: [], events: events(50)});
      log.write('t', {history: [], events: events(60)});
      assert.equal(reopen().threadLog.read('t').events.length, 60);

      const changed = events(40, 'x');
      log.write('t', {history: [], events: changed});
      assert.deepEqual(reopen().threadLog.read('t').events, changed);
    });

    test('thread log: each read is its own copy; changing it changes nothing kept', async () => {
      const {storage} = await backend.open();
      const log = storage.threadLog;
      const saved = {
        history: [{role: 'user', content: 'hi'}] as never[],
        events: [{type: 'turn.started', seq: 1}] as never[],
      };

      log.write('t', saved);

      const first = log.read('t');
      first.events.push({type: 'x'} as never);
      (first.events[0] as {seq: number}).seq = 99;
      first.history.length = 0;

      assert.deepEqual(log.read('t'), saved);
    });
  });
