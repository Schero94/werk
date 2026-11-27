import assert from 'node:assert/strict';
import {readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';

import {
  applyEdits,
  multiEdit,
} from '../../src/control/capabilities/tools/multi-edit.ts';
import {tempSandbox} from '../helpers.ts';

test('edits apply in order, each to the result of the one before', () => {
  const got = applyEdits('one two three', [
    {old_string: 'one', new_string: '1'},
    {old_string: '1 two', new_string: '1 2'},
  ]);

  assert.deepEqual(got, {ok: true, text: '1 2 three', replacements: 2});
});

test('replace_all counts every replacement, and an ambiguous edit is refused', () => {
  assert.deepEqual(
    applyEdits('a a a', [
      {old_string: 'a', new_string: 'b', replace_all: true},
    ]),
    {
      ok: true,
      text: 'b b b',
      replacements: 3,
    },
  );

  const refused = applyEdits('a a', [{old_string: 'a', new_string: 'b'}]);
  assert.equal(refused.ok, false);
  assert.match(
    refused.ok ? '' : refused.error,
    /Edit 1 of 1: old_string matches 2 times/,
  );
});

test('a failing edit changes nothing and says which one failed', async () => {
  const {dir, sandbox} = tempSandbox();
  writeFileSync(path.join(dir, 'f.txt'), 'alpha beta\n');

  const result = await multiEdit.run(
    {
      path: 'f.txt',
      edits: [
        {old_string: 'alpha', new_string: 'ALPHA'},
        {old_string: 'missing', new_string: 'x'},
      ],
    },
    {
      sandbox,
      signal: new AbortController().signal,
      onOutput: () => {},
    },
  );

  assert.equal(result.ok, false);
  assert.match(result.output, /Edit 2 of 2: old_string not found/);
  assert.equal(
    readFileSync(path.join(dir, 'f.txt'), 'utf8'),
    'alpha beta\n',
    'the file is untouched',
  );
});

test('all edits are written together when they all apply', async () => {
  const {dir, sandbox} = tempSandbox();
  writeFileSync(path.join(dir, 'f.txt'), 'alpha beta\n');
  const result = await multiEdit.run(
    {
      path: 'f.txt',
      edits: [
        {old_string: 'alpha', new_string: 'ALPHA'},
        {old_string: 'beta', new_string: 'BETA'},
      ],
    },
    {
      sandbox,
      signal: new AbortController().signal,
      onOutput: () => {},
    },
  );

  assert.equal(result.ok, true);
  assert.equal(readFileSync(path.join(dir, 'f.txt'), 'utf8'), 'ALPHA BETA\n');
});

test('identical old_string and new_string is refused without writing', async () => {
  const {dir, sandbox} = tempSandbox();
  writeFileSync(path.join(dir, 'f.txt'), 'alpha beta\n');

  const refused = applyEdits('alpha beta\n', [
    {old_string: 'alpha', new_string: 'alpha'},
  ]);

  assert.equal(refused.ok, false);
  assert.match(refused.ok ? '' : refused.error, /identical/);

  const result = await multiEdit.run(
    {
      path: 'f.txt',
      edits: [
        {old_string: 'alpha', new_string: 'ALPHA'},
        {old_string: 'beta', new_string: 'beta'},
      ],
    },
    {
      sandbox,
      signal: new AbortController().signal,
      onOutput: () => {},
    },
  );

  assert.equal(result.ok, false);
  assert.match(
    result.output,
    /Edit 2 of 2: old_string and new_string are identical/,
  );

  assert.equal(readFileSync(path.join(dir, 'f.txt'), 'utf8'), 'alpha beta\n');
});
