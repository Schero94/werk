import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {
  JsonFile,
  readJsonFile,
  readJsonFileAsync,
} from '../src/stores/json-file';

const dir = () => mkdtempSync(join(tmpdir(), 'json-file-'));

test('readJsonFile falls back quietly when the file is missing', () => {
  const errors: unknown[] = [];
  const value = readJsonFile(
    join(dir(), 'nope.json'),
    {a: 1},
    {
      onError: e => errors.push(e),
    },
  );

  assert.deepEqual(value, {a: 1});
  assert.equal(errors.length, 0);
});

test('readJsonFile reports a broken file and falls back', () => {
  const file = join(dir(), 'bad.json');
  writeFileSync(file, '{not json');
  const errors: unknown[] = [];

  assert.deepEqual(
    readJsonFile(file, () => [], {onError: e => errors.push(e)}),
    [],
  );

  assert.equal(errors.length, 1);
});

test('readJsonFile falls back when parse throws', async () => {
  const file = join(dir(), 'shape.json');
  writeFileSync(file, '{"n": "x"}');

  const parse = (raw: unknown) => {
    const n = (raw as {n: unknown}).n;
    if (typeof n !== 'number') throw new Error('not a number');

    return n;
  };

  assert.equal(readJsonFile(file, 0, {parse}), 0);
  assert.equal(await readJsonFileAsync(file, 0, {parse}), 0);
});

test('JsonFile round-trips what it writes', async () => {
  const file = new JsonFile<{v: number}>(join(dir(), 'f.json'), {v: 0});

  assert.deepEqual(file.read(), {v: 0});
  file.write({v: 2}, 2);
  assert.deepEqual(file.read(), {v: 2});
  assert.deepEqual(await file.readAsync(), {v: 2});
});
