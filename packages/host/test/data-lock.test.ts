import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {existsSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir, uptime} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {lockDataDir, tryLockDataDir} from '../src/data-lock.ts';

const fresh = () => mkdtempSync(join(tmpdir(), 'data-lock-'));
const bootMinute = () => Math.round((Date.now() / 1000 - uptime()) / 60);

test('a live holder keeps the folder; once released, the next copy gets it', () => {
  const dir = fresh();
  const lock = tryLockDataDir(dir);
  assert.ok('release' in lock);

  // Another live process holding it.
  writeFileSync(
    join(dir, 'host.lock'),
    JSON.stringify({pid: process.ppid, boot: bootMinute()}),
  );

  assert.deepEqual(tryLockDataDir(dir), {heldBy: process.ppid});

  // Releasing leaves another holder's file alone.
  lock.release();
  assert.ok(existsSync(join(dir, 'host.lock')));
});

test('a lock left by a dead process, or from before a restart, is taken over', () => {
  const dir = fresh();
  const child = spawn(process.execPath, ['-e', '']);
  const pid = child.pid!;

  return new Promise<void>(resolve =>
    child.on('exit', () => {
      writeFileSync(
        join(dir, 'host.lock'),
        JSON.stringify({pid, boot: bootMinute()}),
      );

      const fromDead = tryLockDataDir(dir);
      assert.ok('release' in fromDead);
      fromDead.release();
      assert.equal(existsSync(join(dir, 'host.lock')), false);

      // A live pid, but the computer has restarted since.
      writeFileSync(
        join(dir, 'host.lock'),
        JSON.stringify({pid: process.ppid, boot: bootMinute() - 60}),
      );

      const fromBefore = tryLockDataDir(dir);
      assert.ok('release' in fromBefore);
      fromBefore.release();

      // Half-written by a crash.
      writeFileSync(join(dir, 'host.lock'), '');
      assert.ok('release' in tryLockDataDir(dir));
      resolve();
    }),
  );
});

test('waits for a holder that is on its way out', async () => {
  const dir = fresh();
  const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 300)']);
  writeFileSync(
    join(dir, 'host.lock'),
    JSON.stringify({pid: child.pid, boot: bootMinute()}),
  );

  assert.deepEqual(await lockDataDir(dir, 0), {heldBy: child.pid});
  const lock = await lockDataDir(dir, 3000);
  assert.ok('release' in lock);
  lock.release();
});
