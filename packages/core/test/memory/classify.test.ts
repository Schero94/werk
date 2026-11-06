import assert from 'node:assert/strict';
import {test} from 'node:test';

import {alignLabels} from '../../src/intelligence/memory/classify.ts';

const memory = [{id: 'e1'}, {id: 'e2'}];

test('labels come back in item order with sameAs as an entry id', () => {
  const labels = alignLabels(
    [
      {
        index: 2,
        kind: 'measurement',
        about: 'project',
        sameAs: 0,
        why: ' one run ',
      },
      {
        index: 1,
        kind: 'convention',
        about: 'elsewhere',
        sameAs: 2,
        why: 'restates',
      },
    ],
    2,
    memory,
  );

  assert.deepEqual(labels, [
    {kind: 'convention', about: 'elsewhere', why: 'restates', sameAs: 'e2'},
    {kind: 'measurement', about: 'project', why: 'one run'},
  ]);
});

test('a reply that misses, repeats or invents an item is refused', () => {
  const l = (index: number) => ({
    index,
    kind: 'convention' as const,
    about: 'project' as const,
    sameAs: 0,
    why: '',
  });

  assert.throws(() => alignLabels([l(1)], 2, memory));
  assert.throws(() => alignLabels([l(1), l(1)], 2, memory));
  assert.throws(() => alignLabels([l(1), l(3)], 2, memory));
});

test('a sameAs outside the memory list is ignored', () => {
  const [label] = alignLabels(
    [{index: 1, kind: 'gotcha', about: 'project', sameAs: 9, why: ''}],
    1,
    memory,
  );

  assert.equal(label!.sameAs, undefined);
});
