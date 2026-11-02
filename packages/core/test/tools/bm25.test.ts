import assert from 'node:assert/strict';
import {test} from 'node:test';

import {rankBM25, searchWords} from '../../src/shared/bm25.ts';

const docs = [
  {
    id: 'a',
    text: 'Run tests with pnpm test; webhook tests need Redis running.',
  },
  {id: 'b', text: 'The queue worker owns retries.'},
  {id: 'c', text: 'Prefers small commits with short messages.'},
  {id: 'd', text: 'Webhook deliveries retry with backoff.'},
];

const ids = (q: string) =>
  rankBM25(q, docs, d => [{text: d.text}]).map(d => d.id);

test('words are split on case and punctuation, stemmed, without stop words', () => {
  assert.deepEqual(searchWords('getIssues for the_retries'), [
    'get',
    'issue',
    'retry',
  ]);
});

test('ranks by match, finds plurals, and leaves out non-matches', () => {
  assert.deepEqual(ids('webhook tests'), ['a', 'd']);
  assert.deepEqual(ids('retry'), ['b', 'd']);
  assert.deepEqual(ids('the'), []);
});

test('the last word matches as a prefix, and longer words forgive a typo', () => {
  assert.deepEqual(ids('webh').sort(), ['a', 'd']);
  assert.deepEqual(ids('webhok').sort(), ['a', 'd']);
  assert.deepEqual(ids('queu worker'), ['b']);
});

test('a heavier field outranks the same word elsewhere', () => {
  const items = [
    {name: 'notes', body: 'about memory'},
    {name: 'memory', body: 'notes'},
  ];

  const ranked = rankBM25('memory', items, i => [
    {text: i.name, weight: 3},
    {text: i.body},
  ]);

  assert.equal(ranked[0]!.name, 'memory');
});
