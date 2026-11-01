import assert from 'node:assert/strict';
import {test} from 'node:test';

import {findSecrets} from '../src/secret-scan.ts';

test('finds credentials with a known shape', () => {
  assert.deepEqual(findSecrets('ghp_' + 'a'.repeat(36)), ['GitHub token']);
  assert.deepEqual(findSecrets('AKIAABCDEFGHIJKLMNOP'), ['AWS key']);
  assert.ok(findSecrets('postgres://app:hunter22@db/prod').length);
  assert.ok(findSecrets('API_KEY=abcdef1234567890').length);
  assert.ok(findSecrets('-----BEGIN RSA PRIVATE KEY-----').length);
});

test('leaves ordinary notes alone', () => {
  for (const text of [
    'Tests need `pnpm turbo test --filter desktop`',
    'The token budget is 2k for the memory section',
    'Prefers short commit messages',
    'API lives at https://api.example.com/v1',
  ])
    assert.deepEqual(findSecrets(text), [], text);
});

test('finds values the host already keeps secret', () => {
  assert.deepEqual(findSecrets('use abc12345xyz', ['abc12345xyz']), [
    'a saved credential',
  ]);

  assert.deepEqual(findSecrets('short', ['abc']), []);
});
