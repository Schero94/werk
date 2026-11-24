import assert from 'node:assert/strict';
import {test} from 'node:test';

import {parseBtw} from '../src/renderer/src/features/composer/parse-btw.ts';

test('parseBtw extracts a side question and ignores normal messages or bare /btw', () => {
  assert.equal(
    parseBtw('/btw what port does the dev server use?'),
    'what port does the dev server use?',
  );

  assert.equal(
    parseBtw('  /BTW   why did we pick oxlint?\n'),
    'why did we pick oxlint?',
  );

  assert.equal(parseBtw('/btw\nmulti-line\nquestion'), 'multi-line\nquestion');
  assert.equal(parseBtw('/btw'), null);
  assert.equal(parseBtw('/btw   '), null);
  assert.equal(parseBtw('/btw-skill foo'), null);
  assert.equal(parseBtw('please fix /btw parsing'), null);
});
