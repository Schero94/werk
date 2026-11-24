import assert from 'node:assert/strict';
import {test} from 'node:test';

import {parsePr} from '../src/git/branch-pr';

const pr = (fields: Record<string, unknown>): string =>
  JSON.stringify({
    number: 13,
    title: 'Right panel',
    url: 'https://github.com/o/r/pull/13',
    state: 'OPEN',
    isDraft: false,
    ...fields,
  });

test('reads the pull request gh reports, with draft, merged and closed told apart', () => {
  assert.deepEqual(parsePr(pr({})), {
    number: 13,
    title: 'Right panel',
    url: 'https://github.com/o/r/pull/13',
    state: 'open',
  });

  assert.equal(parsePr(pr({isDraft: true}))?.state, 'draft');
  assert.equal(parsePr(pr({state: 'MERGED'}))?.state, 'merged');
  assert.equal(parsePr(pr({state: 'CLOSED', isDraft: true}))?.state, 'closed');
});

test('gives null for anything that is not a pull request with a web link', () => {
  assert.equal(parsePr(''), null);
  assert.equal(parsePr('no pull requests found'), null);
  assert.equal(parsePr(pr({url: 'javascript:alert(1)'})), null);
  assert.equal(parsePr(pr({number: '13'})), null);
});
