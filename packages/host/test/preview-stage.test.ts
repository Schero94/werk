import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {previewHandler, PreviewStage, stagedDir} from '../src/index.ts';

function setup() {
  const data = mkdtempSync(join(tmpdir(), 'rokura-stage-'));
  const stage = new PreviewStage(stagedDir(data));
  // Served by a handler that shares nothing with the stage but the folder, as Electron's main will once the host runs
  // in a process of its own.
  const serve = previewHandler(
    () => data,
    undefined,
    undefined,
    () => stagedDir(data),
  );

  return {
    data,
    stage,
    get: (url: string, headers?: Record<string, string>) =>
      serve(new Request(url, {headers})),
  };
}

test('a staged page is served from the folder, sandboxed like an attachment', async () => {
  const {stage, get} = setup();
  const url = stage.page('<p>hello</p>');
  const res = await get(url);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /<p>hello<\/p>/);
  assert.ok(res.headers.get('content-security-policy'));
});

test('a staged file and a project file are served with their type, with byte ranges', async () => {
  const {data, stage, get} = setup();
  const sent = stage.file('clip.mp4', new Uint8Array([1, 2, 3, 4]))!;
  const res = await get(sent);
  assert.equal(res.headers.get('content-type'), 'video/mp4');
  assert.deepEqual([...new Uint8Array(await res.arrayBuffer())], [1, 2, 3, 4]);

  const pdf = join(data, 'doc.pdf');
  writeFileSync(pdf, '%PDF-1.4 tiny');
  const local = stage.localFile(pdf)!;
  const part = await get(local, {range: 'bytes=0-3'});
  assert.equal(part.status, 206);
  assert.equal(await part.text(), '%PDF');
});

test('other kinds of file are not staged', () => {
  const {stage} = setup();
  assert.equal(stage.file('notes.txt', new Uint8Array([1])), null);
  assert.equal(stage.localFile('/x/notes.txt'), null);
});

test('only the last 30 are kept, and a new host starts with none', async () => {
  const {data, stage, get} = setup();
  const first = stage.page('first');
  for (let i = 0; i < 30; i++) stage.page(`page ${i}`);
  assert.equal(
    readdirSync(stagedDir(data)).filter(n => n.endsWith('.json')).length,
    30,
  );

  assert.equal((await get(first)).status, 404);

  const last = stage.page('last');
  new PreviewStage(stagedDir(data));
  assert.equal(existsSync(stagedDir(data)), false);
  assert.equal((await get(last)).status, 404);
});

test('a key that is not a staged name is refused', async () => {
  const {get} = setup();
  const res = await get(
    'rokura-preview://pending.attachments/..%2F..%2Fsettings',
  );

  assert.equal(res.status, 404);
});
