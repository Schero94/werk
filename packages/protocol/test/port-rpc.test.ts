import assert from 'node:assert/strict';
import {test} from 'node:test';
import {MessageChannel} from 'node:worker_threads';

import {RPC_CLOSED, RpcPeer} from '../src/host-api/port-rpc.ts';

function pair(
  handler?: (name: string, args: unknown[]) => unknown,
  onPush?: (name: string, payload: unknown) => void,
) {
  const {port1, port2} = new MessageChannel();
  const a = new RpcPeer({post: m => port1.postMessage(m)});
  const b = new RpcPeer({post: m => port2.postMessage(m)}, handler, onPush);
  port1.on('message', d => a.receive(d));
  port2.on('message', d => b.receive(d));

  return {
    a,
    b,
    close() {
      port1.close();
    },
  };
}

test('calls get their answers, sync or async, with bytes cloned as bytes', async () => {
  const {a, close} = pair((name, args) => {
    if (name === 'echo') return args[0];
    if (name === 'later') return Promise.resolve('done');
    throw new Error(`Unknown call: ${name}.`);
  });

  const bytes = new Uint8Array([1, 2, 250]);
  const back = (await a.call('echo', [bytes])) as Uint8Array;
  assert.ok(back instanceof Uint8Array);
  assert.deepEqual([...back], [1, 2, 250]);
  assert.equal(await a.call('later'), 'done');
  assert.equal(a.waiting, 0);
  close();
});

test('errors come back with their message, thrown or rejected', async () => {
  const {a, close} = pair(name => {
    if (name === 'reject') return Promise.reject(new Error('no luck'));
    throw new Error('thrown here');
  });

  await assert.rejects(a.call('throw'), /thrown here/);
  await assert.rejects(a.call('reject'), /no luck/);
  close();
});

test('pushes reach the other side in order', async () => {
  const seen: unknown[] = [];
  const {a, close} = pair(undefined, (name, payload) =>
    seen.push([name, payload]),
  );

  a.push('one', 1);
  a.push('two', {x: 2});
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.deepEqual(seen, [
    ['one', 1],
    ['two', {x: 2}],
  ]);

  close();
});

test('closing fails calls still waiting and any made after', async () => {
  const {a, close} = pair(() => new Promise(() => {}));
  const waiting = a.call('never');
  a.close();
  await assert.rejects(waiting, new RegExp(RPC_CLOSED));
  await assert.rejects(a.call('again'), new RegExp(RPC_CLOSED));
  close();
});
