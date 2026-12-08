import assert from 'node:assert/strict';
import type {AddressInfo} from 'node:net';
import {describe, it} from 'node:test';

import {createHttpServer} from '../src/http';

describe('HTTP server /healthz security gating', () => {
  it('returns minimal {ok: true} publicly and verbose diagnostics only when authenticated', async () => {
    const server = createHttpServer({
      gate: {
        refusal: 'Unauthorized',
        routes: async () => false,
        reach: token =>
          token === 'valid-token'
            ? {
                dispatcher: {handle: async () => null} as never,
                events: {subscribe: () => () => {}} as never,
              }
            : undefined,
      },
      healthCheck: () => ({
        pool: {totalCount: 2, idleCount: 1, waitingCount: 0, max: 15},
        memoryMb: {rss: 120, heapUsed: 64},
      }),
    });

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const {port} = server.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;

    try {
      // Public request (even with ?verbose=1) gets minimal {ok: true}.
      const pubRes = await fetch(`${base}/healthz?verbose=1`);
      assert.equal(pubRes.status, 200);
      assert.deepEqual(await pubRes.json(), {ok: true});

      // Authenticated request with ?verbose=1 gets full diagnostics.
      const authRes = await fetch(`${base}/healthz?verbose=1`, {
        headers: {authorization: 'Bearer valid-token'},
      });

      assert.equal(authRes.status, 200);
      const body = (await authRes.json()) as {
        ok: boolean;
        pool?: {max: number};
        memoryMb?: {rss: number};
      };

      assert.equal(body.ok, true);
      assert.equal(body.pool?.max, 15);
      assert.equal(body.memoryMb?.rss, 120);
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it('returns 503 {ok: false} without leaking internal error details on health failure', async () => {
    const server = createHttpServer({
      gate: {
        refusal: 'Unauthorized',
        routes: async () => false,
        reach: () => undefined,
      },
      healthCheck: () => {
        throw new Error('password authentication failed for user postgres');
      },
    });

    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const {port} = server.address() as AddressInfo;

    try {
      const res = await fetch(`http://127.0.0.1:${port}/healthz`);
      assert.equal(res.status, 503);
      assert.deepEqual(await res.json(), {ok: false});
    } finally {
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });
});
