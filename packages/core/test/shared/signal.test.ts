import assert from 'node:assert/strict';
import {test} from 'node:test';

import {withTimeout} from '../../src/shared/signal.ts';

test('a caller signal keeps the deadline: it still aborts on time', async () => {
  const caller = new AbortController();
  const signal = withTimeout(caller.signal, 20);

  await new Promise(r => setTimeout(r, 60));

  assert.equal(signal.aborted, true);
  assert.equal((signal.reason as Error).name, 'TimeoutError');
  assert.equal(caller.signal.aborted, false);
});

test('the caller can still cancel before the deadline', () => {
  const caller = new AbortController();
  const signal = withTimeout(caller.signal, 60_000);

  caller.abort(new Error('stop'));

  assert.equal(signal.aborted, true);
  assert.equal((signal.reason as Error).message, 'stop');
});

test('without a caller signal it is just the deadline', async () => {
  const signal = withTimeout(undefined, 20);

  await new Promise(r => setTimeout(r, 60));

  assert.equal(signal.aborted, true);
});
