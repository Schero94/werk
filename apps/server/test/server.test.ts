import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdtempSync, rmSync} from 'node:fs';
import type {AddressInfo} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {after, before, test} from 'node:test';

import {
  API_VERSION_HEADER,
  HOST_API_VERSION,
} from '@n8n-loop/protocol/host-api/wire';
import {localBoxes} from '@n8n-loop/sandbox';

import {type CloudServer, createCloudServer} from '../src/server';

let dir: string;
let server: CloudServer;
let base: string;

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'rokura-server-'));
  server = createCloudServer(
    {
      dataDir: join(dir, 'data'),
      secretKey: randomBytes(32).toString('base64'),
    },
    {cloudProvider: localBoxes(join(dir, 'boxes')), loadCatalog: false},
  );

  await new Promise<void>(resolve =>
    server.http.listen(0, '127.0.0.1', resolve),
  );

  base = `http://127.0.0.1:${(server.http.address() as AddressInfo).port}`;
});

after(async () => {
  await server.close();
  rmSync(dir, {recursive: true, force: true});
});

const version = {[API_VERSION_HEADER]: String(HOST_API_VERSION)};

const post = (
  path: string,
  body: unknown,
  token?: string,
  headers: Record<string, string> = version,
) =>
  fetch(base + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...headers,
      ...(token ? {authorization: `Bearer ${token}`} : {}),
    },
    body: JSON.stringify(body),
  });

async function pair(name = 'Laptop'): Promise<{token: string; id: string}> {
  const {code} = server.devices.newPairingCode();
  const res = await post('/api/pair', {code, name});
  assert.equal(res.status, 200);
  const body = (await res.json()) as {token: string; device: {id: string}};

  return {token: body.token, id: body.device.id};
}

const call = async (token: string, name: string, args: unknown[] = []) =>
  (await (await post('/api/call', {name, args}, token)).json()) as {
    ok: boolean;
    value?: unknown;
    error?: string;
  };

test('only paired devices get in, and a pairing code works once', async () => {
  assert.equal(
    (await post('/api/call', {name: 'getWorkspace', args: []})).status,
    401,
  );

  const {code} = server.devices.newPairingCode();
  assert.equal((await post('/api/pair', {code, name: 'A'})).status, 200);
  assert.equal((await post('/api/pair', {code, name: 'B'})).status, 403);
  assert.equal(
    (await post('/api/pair', {code: '000000x', name: 'C'})).status,
    403,
  );
});

test('serves portable calls and refuses desktop-only ones', async () => {
  const {token} = await pair();

  const ws = await call(token, 'getWorkspace');
  assert.equal(ws.ok, true);
  const view = ws.value as {placements: string[]; activePlacement: string};
  assert.deepEqual(view.placements, ['cloud']);
  assert.equal(view.activePlacement, 'cloud');

  const terminal = await call(token, 'pickFolders');
  assert.equal(terminal.ok, false);
  assert.match(terminal.error!, /computer running the host/);

  const bad = await call(token, 'noSuchCall');
  assert.equal(bad.ok, false);
});

test('projects are repositories, never folders on the server', async () => {
  const {token} = await pair();

  const folder = await call(token, 'createProject', [
    {name: 'Mine', sources: [{kind: 'folder', path: dir}]},
  ]);

  assert.equal(folder.ok, false);
  assert.match(folder.error!, /git repositories/);

  const repo = await call(token, 'createProject', [
    {name: 'Repo', sources: [{kind: 'repo', url: 'https://github.com/o/r'}]},
  ]);

  assert.equal(repo.ok, true, repo.error);
  const ws = (await call(token, 'getWorkspace')).value as {
    projects: {name: string}[];
    activePlacement: string;
  };

  assert.ok(ws.projects.some(p => p.name === 'Repo'));
  assert.equal(ws.activePlacement, 'cloud');
});

test('cloud keys saved through updateSettings are kept, and only reported as set', async () => {
  const {token} = await pair();
  interface View {
    daytona: {hasApiKey: boolean; apiUrl: string | null; hasGitToken: boolean};
  }

  const saved = await call(token, 'updateSettings', [
    {daytonaApiKey: 'dtn_test', gitToken: 'ghp_test', turnHistoryMB: 10},
  ]);

  assert.equal(saved.ok, true, saved.error);
  assert.deepEqual((saved.value as View).daytona, {
    hasApiKey: true,
    apiUrl: null,
    hasGitToken: true,
  });

  assert.doesNotMatch(JSON.stringify(saved.value), /dtn_test|ghp_test/);

  const read = (await call(token, 'getSettings')).value as View;
  assert.equal(read.daytona.hasApiKey, true);

  const cleared = await call(token, 'updateSettings', [{gitToken: null}]);
  assert.equal((cleared.value as View).daytona.hasGitToken, false);
  assert.equal((cleared.value as View).daytona.hasApiKey, true);
});

test('pushes stream to paired devices', async () => {
  const {token} = await pair();
  const controller = new AbortController();
  const res = await fetch(`${base}/api/events`, {
    headers: {authorization: `Bearer ${token}`, ...version},
    signal: controller.signal,
  });

  assert.equal(res.status, 200);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();

  // Any change to the workspace pushes the new view.
  await call(token, 'createProject', [
    {name: 'Pushed', sources: [{kind: 'repo', url: 'https://github.com/o/p'}]},
  ]);

  let text = '';

  while (!text.includes('"workspaceChanged"')) {
    const {value, done} = await reader.read();
    if (done) break;
    text += decoder.decode(value);
  }

  controller.abort();
  assert.match(text, /"workspaceChanged"/);
});

test('a client on an older contract, or none, is told to update, and the host says its own', async () => {
  const {token} = await pair();
  const none = await post(
    '/api/call',
    {name: 'getWorkspace', args: []},
    token,
    {},
  );

  assert.equal(none.status, 426);
  assert.match(
    ((await none.json()) as {error: string}).error,
    /Update the app/,
  );

  const stream = await fetch(`${base}/api/events`, {
    headers: {authorization: `Bearer ${token}`, [API_VERSION_HEADER]: '0'},
  });

  assert.equal(stream.status, 426);

  const ok = await post('/api/call', {name: 'getWorkspace', args: []}, token);
  assert.equal(ok.headers.get(API_VERSION_HEADER), String(HOST_API_VERSION));
});

test('bytes in a call arrive as bytes, not as an object of numbered keys', async () => {
  const {token} = await pair();
  const message = (data: unknown) =>
    call(token, 'sendMessage', [
      {
        text: 'read this',
        attachments: [{name: 'a.txt', mediaType: 'text/plain', data}],
      },
    ]);

  // Plain JSON turns bytes into {"0":…}, which the contract rejects before the call runs.
  const raw = await message({0: 104, 1: 105});
  assert.equal(raw.ok, false);
  assert.equal(raw.error, 'Invalid input');

  // Encoded, the bytes pass the contract; the call then fails only for want of a thread to send to.
  const encoded = await message({$bytes: Buffer.from('hi').toString('base64')});
  assert.notEqual(encoded.error, 'Invalid input');
  assert.ok(encoded.error, 'still fails, but for another reason');
});

test('a revoked device is shut out', async () => {
  const {token, id} = await pair('Phone');
  assert.equal((await call(token, 'getWorkspace')).ok, true);

  const other = await pair('Admin');
  const res = await fetch(`${base}/api/devices/${id}`, {
    method: 'DELETE',
    headers: {authorization: `Bearer ${other.token}`},
  });

  assert.equal(res.status, 200);
  assert.equal(
    (await post('/api/call', {name: 'getWorkspace', args: []}, token)).status,
    401,
  );
});
