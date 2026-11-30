import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {openPglite} from '../src/data/pg/sql.ts';

describe('PGlite worker thread', () => {
  it('runs heavy queries off the main event loop without stalling timers', async () => {
    const sql = await openPglite();

    try {
      let ticks = 0;
      const timer = setInterval(() => {
        ticks++;
      }, 10);

      // Deliberately CPU-heavy WASM query (~150-400ms in PGlite). On the main thread this would
      // freeze the event loop and yield 0 ticks until it finishes; in a worker thread timers keep firing.
      const rows = await sql.query<{total: string}>(
        `select count(*)::text as total
         from generate_series(1, 300000) as g
         where md5(g::text) like 'a%'`,
      );

      clearInterval(timer);

      assert.ok(Number(rows[0]?.total) > 0);
      assert.ok(
        ticks >= 3,
        `expected event loop timers to keep firing during heavy PGlite query, got ${ticks} tick(s)`,
      );
    } finally {
      await sql.close();
    }
  });

  it('preserves Postgres error metadata and rolls back failed transactions cleanly', async () => {
    const sql = await openPglite();

    try {
      await sql.exec(
        'create table items (id int primary key, label text not null)',
      );

      await sql.query('insert into items (id, label) values ($1, $2)', [
        1,
        'first',
      ]);

      await assert.rejects(
        () =>
          sql.transaction(async tx => {
            await tx.query('insert into items (id, label) values ($1, $2)', [
              2,
              'rolled-back',
            ]);

            await tx.query('insert into items (id, label) values ($1, $2)', [
              1,
              'duplicate',
            ]);
          }),
        (err: Error & {code?: string}) => {
          assert.equal(err.code, '23505');

          return true;
        },
      );

      const rows = await sql.query<{id: number; label: string}>(
        'select id, label from items order by id',
      );

      assert.deepEqual(rows, [{id: 1, label: 'first'}]);
    } finally {
      await sql.close();
    }
  });
});
