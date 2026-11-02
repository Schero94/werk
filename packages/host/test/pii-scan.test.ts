import assert from 'node:assert/strict';
import {test} from 'node:test';

import {findPersonalData, luhn} from '../src/pii-scan.ts';

test('finds email addresses and Luhn-valid card numbers', () => {
  assert.deepEqual(findPersonalData('Ping riqwan@example.com'), [
    'email address',
  ]);

  assert.deepEqual(findPersonalData('card 4111 1111 1111 1111'), [
    'card number',
  ]);

  assert.deepEqual(findPersonalData('card 4111-1111-1111-1111'), [
    'card number',
  ]);
});

test('leaves long numbers that are not cards alone', () => {
  for (const text of [
    'Build 1730505600000 is the one that shipped',
    'Order id 1234567890123',
    'Padding 0000000000000000',
    'Uses the @scope/pkg import style',
    'Tests run with pnpm -F core test',
  ])
    assert.deepEqual(findPersonalData(text), [], text);
});

test('luhn', () => {
  assert.equal(luhn('4111111111111111'), true);
  assert.equal(luhn('4111111111111112'), false);
});
