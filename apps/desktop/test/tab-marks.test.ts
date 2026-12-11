import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  isTabMark,
  pinnedFirst,
  type TabMark,
  withMark,
} from '../src/renderer/src/features/tabs/tab-marks.ts';

test('pinning a tab and giving it a colour are kept together', () => {
  let marks: TabMark[] = [];
  marks = withMark(marks, 'a', {pinned: true});
  marks = withMark(marks, 'a', {color: 'blue'});

  assert.deepEqual(marks, [{id: 'a', pinned: true, color: 'blue'}]);
});

test('one tab changing leaves the others as they were', () => {
  const marks = withMark([{id: 'a', pinned: true}], 'b', {color: 'red'});

  assert.deepEqual(marks, [
    {id: 'a', pinned: true},
    {id: 'b', color: 'red'},
  ]);
});

test('a tab with nothing left set is dropped', () => {
  let marks = withMark([], 'a', {pinned: true, color: 'green'});
  marks = withMark(marks, 'a', {pinned: false});
  assert.deepEqual(marks, [{id: 'a', color: 'green'}]);
  assert.deepEqual(withMark(marks, 'a', {color: null}), []);
});

test('pinned tabs come first, each kind in the order it had', () => {
  const pinned = new Set(['c', 'a']);

  assert.deepEqual(
    pinnedFirst(['a', 'b', 'c', 'd'], id => pinned.has(id)),
    ['a', 'c', 'b', 'd'],
  );
});

test('what was kept is checked when it is read back', () => {
  assert.ok(isTabMark({id: 'a', pinned: true, color: 'teal'}));
  assert.ok(isTabMark({id: 'a'}));
  assert.ok(!isTabMark({id: 'a', color: 'mauve'}));
  assert.ok(!isTabMark({pinned: true}));
  assert.ok(!isTabMark(null));
});
