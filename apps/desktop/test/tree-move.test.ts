import assert from 'node:assert/strict';
import {test} from 'node:test';

import {canDropOn} from '../src/renderer/src/features/artifacts/tree-move.ts';

test('canDropOn allows a folder or file to move into an unrelated folder', () => {
  assert.equal(canDropOn('app/a.txt', 'app/sub'), true);
  assert.equal(canDropOn('app/sub', 'app/other'), true);
  assert.equal(canDropOn('app/deep/a.txt', 'app'), true);
});

test('canDropOn refuses dropping onto itself, its own child, or where it already is', () => {
  assert.equal(canDropOn('app/sub', 'app/sub'), false);
  assert.equal(canDropOn('app/sub', 'app/sub/child'), false);
  assert.equal(canDropOn('app/sub', 'app'), false);
  assert.equal(canDropOn('a.txt', ''), false);
});
