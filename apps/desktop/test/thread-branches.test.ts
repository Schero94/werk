import assert from 'node:assert/strict';
import {test} from 'node:test';

import {branchesToRecord, rehome} from '../src/main/thread-branches.ts';

const wts = [{id: 'w1', branch: 'new-work'}];

test("a thread's branch is recorded from the folder it is in", () => {
  const got = branchesToRecord(
    [
      {id: 'a'},
      {id: 'b', worktreeId: 'w1'},
      {id: 'c', branch: 'kept'},
      {id: 'd', worktreeId: 'gone'},
    ],
    'main',
    wts,
  );

  assert.deepEqual(
    [...got],
    [
      ['a', 'main'],
      ['b', 'new-work'],
    ],
  );
});

test('threads follow their branch when the branches trade places', () => {
  // main and new-work were swapped, outside the app or in it: main now lives in the worktree.
  const swapped = [{id: 'w1', branch: 'main'}];
  const moves = rehome(
    [
      {id: 'a', branch: 'main'},
      {id: 'b', branch: 'new-work', worktreeId: 'w1'},
    ],
    'new-work',
    swapped,
  );

  assert.deepEqual(
    [...moves],
    [
      ['a', 'w1'],
      ['b', null],
    ],
  );
});

test("threads already where their branch is don't move, and a branch checked out nowhere leaves its threads", () => {
  assert.equal(
    rehome(
      [
        {id: 'a', branch: 'main'},
        {id: 'b', branch: 'new-work', worktreeId: 'w1'},
      ],
      'main',
      wts,
    ).size,
    0,
  );

  assert.equal(
    rehome([{id: 'x', branch: 'gone', worktreeId: 'w1'}], 'main', wts).size,
    0,
  );

  assert.equal(
    rehome([{id: 'y'}], 'main', wts).size,
    0,
    'a thread with no recorded branch is left alone',
  );
});
