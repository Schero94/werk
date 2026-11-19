import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {test} from 'node:test';

import {ownerAlive} from '../src/memory/dreaming.ts';

test('a lease taken by a copy of the app that has exited no longer holds', () => {
  assert.equal(ownerAlive(`${process.pid}-${Date.now()}`), true);

  const gone = spawnSync(process.execPath, ['-e', '0']).pid;
  assert.equal(ownerAlive(`${gone}-${Date.now()}`), false);

  // An owner it can't read is taken to be running, as before.
  assert.equal(ownerAlive('someone-else'), true);
});
