import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {CheckRun} from '@n8n-loop/protocol/host-api/checks';

import {
  checksSummary,
  matchesThreadFilter,
} from '../src/renderer/src/features/checks/checks-pure.ts';

const check = (bucket: CheckRun['bucket']): CheckRun => ({
  name: 'x',
  bucket,
  state: 'x',
  workflow: null,
  link: null,
  startedAt: null,
  completedAt: null,
});

test('checksSummary joins non-zero parts, failing first', () => {
  assert.equal(
    checksSummary([check('fail'), check('pending'), check('pass')]),
    '1 failing · 1 pending · 1 passing',
  );

  assert.equal(checksSummary([check('pass'), check('pass')]), '2 passing');
});

test('checksSummary skips zero parts, and is empty for nothing countable', () => {
  assert.equal(checksSummary([]), '');
  assert.equal(checksSummary([check('skipping'), check('cancel')]), '');
});

test('matchesThreadFilter shows unresolved threads under "unresolved"', () => {
  assert.equal(matchesThreadFilter('unresolved', {resolved: false}), true);
  assert.equal(matchesThreadFilter('unresolved', {resolved: true}), false);
});

test('matchesThreadFilter shows resolved threads under "resolved"', () => {
  assert.equal(matchesThreadFilter('resolved', {resolved: true}), true);
  assert.equal(matchesThreadFilter('resolved', {resolved: false}), false);
});

test('matchesThreadFilter shows every thread under "all"', () => {
  assert.equal(matchesThreadFilter('all', {resolved: true}), true);
  assert.equal(matchesThreadFilter('all', {resolved: false}), true);
});
