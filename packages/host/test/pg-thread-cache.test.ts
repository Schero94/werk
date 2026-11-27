import assert from 'node:assert/strict';
import {test} from 'node:test';

import {migrate} from '../src/data/pg/migrations.ts';
import {PgThreadLog} from '../src/data/pg/pg-storage.ts';
import {openPglite, type SyncSql} from '../src/data/pg/sql.ts';

/** The database, counting the queries that reach it, and failing the next one that matches `failNext` if set. */
async function counted(): Promise<{
  sql: SyncSql;
  queries: () => number;
  failNext: (match: string) => void;
}> {
  const sql = await openPglite();
  migrate(sql);
  let queries = 0;
  let fail: string | undefined;

  return {
    queries: () => queries,
    failNext: match => {
      fail = match;
    },
    sql: {
      query(text, params) {
        queries++;

        if (fail && text.includes(fail)) {
          fail = undefined;
          throw new Error('injected failure');
        }

        return sql.query(text, params);
      },
      exec: text => sql.exec(text),
      transaction: fn => sql.transaction(fn),
      close: () => sql.close(),
    },
  };
}

const events = (n: number, tag = '') =>
  Array.from({length: n}, (_, i) => ({
    type: 'turn.started',
    seq: i + 1,
    tag: `${tag}${i}`,
  })) as never[];

test('reading a thread again, and checking its versions, does not reach the database', async () => {
  const db = await counted();
  const log = new PgThreadLog(db.sql);
  log.write('t', {history: [], events: events(20)});

  const before = db.queries();
  assert.equal(log.read('t').events.length, 20);
  assert.equal(log.read('t').events.length, 20);
  log.version('t');
  log.eventsVersion('t');
  log.size('t');
  assert.equal(db.queries(), before, 'all answered from what is held');

  // A fresh start (nothing held) reads the rows once, then holds them.
  const fresh = new PgThreadLog(db.sql);
  const cold = db.queries();
  assert.deepEqual(fresh.read('t'), log.read('t'));
  const afterFirst = db.queries();
  assert.ok(afterFirst > cold);
  fresh.read('t');
  fresh.version('t');
  assert.equal(db.queries(), afterFirst);
});

test('versions follow writes, journal steps and removal', async () => {
  const db = await counted();
  const log = new PgThreadLog(db.sql);
  log.write('t', {history: [], events: events(3)});
  const v = log.version('t');
  const ev = log.eventsVersion('t');

  log.appendJournal('t', {seq: 4} as never);
  assert.equal(log.version('t'), v, 'a journal step leaves the saved version');
  assert.notEqual(log.eventsVersion('t'), ev);

  log.write('t', {history: [], events: events(4)});
  assert.ok(log.version('t') > v);
  log.clearJournal('t');

  // What's held agrees with what a fresh start reads.
  const fresh = new PgThreadLog(db.sql);
  assert.equal(fresh.version('t'), log.version('t'));
  assert.equal(fresh.eventsVersion('t'), log.eventsVersion('t'));
  assert.equal(fresh.size('t'), log.size('t'));

  log.remove('t');
  assert.equal(log.version('t'), 0);
  assert.deepEqual(log.read('t'), {history: [], events: []});
});

test('the cache keeps to its budget, dropping the least recently used thread first', async () => {
  const db = await counted();
  const one = JSON.stringify(events(10, 'a')).length + 2;
  const log = new PgThreadLog(db.sql, one * 2 + 10);

  log.write('a', {history: [], events: events(10, 'a')});
  log.write('b', {history: [], events: events(10, 'b')});
  log.read('a'); // a is now the most recent
  log.write('c', {history: [], events: events(10, 'c')});

  assert.equal(log.cacheStats().threads, 2);
  assert.ok(log.cacheStats().chars <= one * 2 + 10);

  const before = db.queries();
  log.read('a');
  log.read('c');
  assert.equal(db.queries(), before, 'a and c are held');
  assert.deepEqual(
    log.read('b').events,
    events(10, 'b'),
    'b reads from the database',
  );

  assert.ok(db.queries() > before);

  // One thread bigger than the whole budget is read, not held.
  const small = new PgThreadLog(db.sql, 10);
  small.read('a');
  assert.equal(small.cacheStats().threads, 0);
});

test('a failed save leaves reads giving what is kept', async () => {
  const db = await counted();
  const log = new PgThreadLog(db.sql);
  log.write('t', {history: [], events: events(5)});
  const v = log.version('t');

  db.failNext('insert into thread_logs');
  assert.throws(() => log.write('t', {history: [], events: events(8, 'x')}));

  assert.equal(log.version('t'), v);
  assert.deepEqual(log.read('t').events, events(5));

  // And the next save still writes the whole change.
  log.write('t', {history: [], events: events(8, 'x')});
  assert.deepEqual(new PgThreadLog(db.sql).read('t').events, events(8, 'x'));
});

test('forgetting drops everything held, for tables changed behind its back', async () => {
  const db = await counted();
  const log = new PgThreadLog(db.sql);
  log.write('t', {history: [], events: events(5)});
  db.sql.exec(
    'truncate thread_logs, thread_messages, thread_events, thread_journal',
  );

  log.forget();
  assert.equal(log.version('t'), 0);
  assert.deepEqual(log.read('t'), {history: [], events: []});
});

test('readEvents skips thread_messages and empty journals skip thread_journal', async () => {
  const db = await counted();
  const log = new PgThreadLog(db.sql);
  log.write('t', {
    history: [{role: 'user', content: 'hi'} as never],
    events: events(4),
  });

  // Fresh instance with cold cache: readEvents loads metas + thread_events only (no thread_messages).
  const fresh = new PgThreadLog(db.sql);
  const before = db.queries();
  assert.equal(fresh.readEvents('t').length, 4);
  assert.equal(db.queries() - before, 2, 'metas + thread_events only');

  // Empty journal (journal_version === 0) hits zero SQL queries.
  const beforeJournal = db.queries();
  assert.deepEqual(fresh.journal('t'), []);
  assert.equal(db.queries(), beforeJournal);

  // After append + clear, journal_version is non-zero; fresh checks once, remembers empty, then skips SQL.
  fresh.appendJournal('t', {seq: 5} as never);
  assert.equal(fresh.journal('t').length, 1);
  fresh.clearJournal('t');
  const afterClear = db.queries();
  assert.deepEqual(fresh.journal('t'), []);
  assert.equal(db.queries(), afterClear, 'clearJournal marks empty');

  const fresh2 = new PgThreadLog(db.sql);
  fresh2.version('t');
  const q1 = db.queries();
  assert.deepEqual(fresh2.journal('t'), []);
  assert.equal(db.queries(), q1 + 1, 'checks once when journal_version > 0');
  assert.deepEqual(fresh2.journal('t'), []);
  assert.equal(db.queries(), q1 + 1, 'remembers empty journal');
});
