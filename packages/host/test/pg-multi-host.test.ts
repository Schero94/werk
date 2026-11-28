import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {describe, it} from 'node:test';

import {DataStore, type CollectionSpec} from '../src/data/data-store';
import {BindingBackend} from '../src/data/host-bindings';
import {migrate} from '../src/data/pg/migrations';
import {pgStorage} from '../src/data/pg/pg-storage';
import {ServerSql} from '../src/data/pg/server-sql';
import {openPglite, type Sql} from '../src/data/pg/sql';
import {RevConflict} from '../src/data/record';

const SPECS: readonly CollectionSpec[] = [
  {kind: 'projects', scope: 'account', ordered: true},
  {kind: 'threads', scope: 'account'},
  {kind: 'selection', scope: 'host'},
];

interface Item {
  id: string;
  title: string;
  rev?: number;
}

/**
 * Multi-host Postgres tests: two independent DataStore / PgThreadLog instances sharing one database, exercising
 * `ensureFresh`, optimistic concurrency (`commitStrict` / `RevConflict`), expiring thread leases, monotonic
 * change-feed epochs, and non-blocking concurrent async queries.
 */
function suite(
  label: string,
  openSql: () => Promise<{sql: Sql; close: () => Promise<void>}>,
): void {
  describe(`pg multi-host (${label})`, () => {
    it('ensureFresh picks up another host’s writes cheaply and stays quiet when nothing changed', async () => {
      const {sql, close} = await openSql();

      try {
        await migrate(sql);
        const s1 = pgStorage(sql);
        const s2 = pgStorage(sql);
        const hostA = await DataStore.open(s1.workspace, SPECS);
        const hostB = await DataStore.open(s2.workspace, SPECS);

        // No-op when nothing changed.
        assert.deepEqual(await hostB.ensureFresh(), []);

        // Host A creates a thread.
        hostA.records<Item>('threads').push({id: 't1', title: 'from A'});
        hostA.commit();
        await hostA.flush();

        // Host B sees it via ensureFresh.
        const changes = await hostB.ensureFresh();
        assert.equal(changes.length, 1);
        assert.equal(changes[0]!.id, 't1');
        assert.equal(hostB.records<Item>('threads')[0]?.title, 'from A');

        // Second ensureFresh is a no-op again.
        assert.deepEqual(await hostB.ensureFresh(), []);
      } finally {
        await close();
      }
    });

    it('commitStrict rejects with RevConflict when another host wrote a newer revision first', async () => {
      const {sql, close} = await openSql();

      try {
        await migrate(sql);
        const s1 = pgStorage(sql);
        const s2 = pgStorage(sql);
        const hostA = await DataStore.open(s1.workspace, SPECS);
        hostA.records<Item>('threads').push({id: 't1', title: 'v1'});
        await hostA.commitStrict();

        const hostB = await DataStore.open(s2.workspace, SPECS);
        assert.equal(hostB.records<Item>('threads')[0]?.rev, 1);

        // Host A updates t1 -> rev 2.
        hostA.records<Item>('threads')[0]!.title = 'v2 from A';
        await hostA.commitStrict();

        // Host B still has rev 1 and tries a strict write -> RevConflict, and reloads v2 from A.
        hostB.records<Item>('threads')[0]!.title = 'stale from B';
        await assert.rejects(() => hostB.commitStrict(), RevConflict);
        assert.equal(hostB.records<Item>('threads')[0]?.title, 'v2 from A');
        assert.equal(hostB.records<Item>('threads')[0]?.rev, 2);

        // Retrying after reload succeeds -> rev 3.
        hostB.records<Item>('threads')[0]!.title = 'v3 from B';
        await hostB.commitStrict();
        assert.equal(hostB.records<Item>('threads')[0]?.rev, 3);
      } finally {
        await close();
      }
    });

    it('isolates per-device selection across hosts via BindingBackend', async () => {
      const {sql, close} = await openSql();

      try {
        await migrate(sql);
        const s = pgStorage(sql);
        const hostA = await DataStore.open(
          new BindingBackend(s.workspace, 'host-a'),
          SPECS,
        );

        const hostB = await DataStore.open(
          new BindingBackend(s.workspace, 'host-b'),
          SPECS,
        );

        hostA.records<{id: string; activeThreadId: string}>('selection').push({
          id: 'selection',
          activeThreadId: 't-a',
        });

        hostA.commit();
        await hostA.flush();

        hostB.records<{id: string; activeThreadId: string}>('selection').push({
          id: 'selection',
          activeThreadId: 't-b',
        });

        hostB.commit();
        await hostB.flush();

        const hostAReloaded = await DataStore.open(
          new BindingBackend(s.workspace, 'host-a'),
          SPECS,
        );

        const hostBReloaded = await DataStore.open(
          new BindingBackend(s.workspace, 'host-b'),
          SPECS,
        );

        assert.equal(
          hostAReloaded.records<{id: string; activeThreadId: string}>(
            'selection',
          )[0]?.activeThreadId,
          't-a',
        );

        assert.equal(
          hostBReloaded.records<{id: string; activeThreadId: string}>(
            'selection',
          )[0]?.activeThreadId,
          't-b',
        );
      } finally {
        await close();
      }
    });

    it('issues distinct monotonic change-feed epochs from the database sequence', async () => {
      const {sql, close} = await openSql();

      try {
        await migrate(sql);
        const s = pgStorage(sql);
        const a = await DataStore.open(s.workspace, SPECS);
        const b = await DataStore.open(s.workspace, SPECS);
        assert.notEqual(a.epoch, b.epoch);
        assert.ok(Number(b.epoch) > Number(a.epoch));
      } finally {
        await close();
      }
    });

    it('enforces expiring thread leases and allows takeover after expiry or release', async () => {
      const {sql, close} = await openSql();

      try {
        await migrate(sql);
        const logA = pgStorage(sql).threadLog;
        const logB = pgStorage(sql).threadLog;
        const t0 = 1_700_000_000_000;

        // Host A acquires lease for 30s.
        assert.equal(await logA.acquireLease('t1', 'host-a', 30_000, t0), true);
        assert.equal(await logB.leaseOwner('t1', t0 + 1_000), 'host-a');

        // Host B cannot steal an unexpired lease.
        assert.equal(
          await logB.acquireLease('t1', 'host-b', 30_000, t0 + 10_000),
          false,
        );

        // Host A can renew its own lease.
        assert.equal(
          await logA.acquireLease('t1', 'host-a', 30_000, t0 + 15_000),
          true,
        );

        // Once expired, Host B takes over cleanly.
        assert.equal(
          await logB.acquireLease('t1', 'host-b', 30_000, t0 + 50_000),
          true,
        );

        assert.equal(await logA.leaseOwner('t1', t0 + 50_001), 'host-b');

        // Host A releasing doesn't touch Host B's lease.
        await logA.releaseLease('t1', 'host-a');
        assert.equal(await logB.leaseOwner('t1', t0 + 50_002), 'host-b');

        // Host B releasing clears it immediately.
        await logB.releaseLease('t1', 'host-b');
        assert.equal(await logB.leaseOwner('t1', t0 + 50_003), null);
      } finally {
        await close();
      }
    });
  });
}

suite('pglite', async () => {
  const sql = await openPglite();

  return {sql, close: () => sql.close()};
});

const PG_URL = process.env.LOOP_TEST_PG_URL;

if (PG_URL) {
  suite('postgres', async () => {
    const schema = `t_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
    const sql = new ServerSql(PG_URL, schema);

    return {
      sql,
      close: async () => {
        await sql.exec(`drop schema if exists "${schema}" cascade`);
        await sql.close();
      },
    };
  });

  describe('ServerSql non-blocking event loop', () => {
    it('does not block timers while running 100 concurrent Postgres writes', async () => {
      const schema = `t_${randomUUID().replaceAll('-', '').slice(0, 16)}`;
      const sql = new ServerSql(PG_URL, schema);

      try {
        await migrate(sql);
        const s = pgStorage(sql);
        let ticks = 0;
        const timer = setInterval(() => {
          ticks++;
        }, 5);

        await Promise.all(
          Array.from({length: 100}, (_, i) =>
            s.documents.write(`doc-${i}.json`, JSON.stringify({i})),
          ),
        );

        clearInterval(timer);
        assert.ok(
          ticks > 0,
          `expected event-loop timer ticks during 100 Postgres writes, got ${ticks}`,
        );
      } finally {
        await sql.exec(`drop schema if exists "${schema}" cascade`);
        await sql.close();
      }
    });
  });
}
