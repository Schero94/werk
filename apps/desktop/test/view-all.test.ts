import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  type FileChange,
  withOtherFiles,
} from '../src/renderer/src/features/changes/file-changes.ts';

const ours: FileChange = {
  path: 'a.ts',
  written: false,
  hunks: [{removed: ['x'], added: ['y']}],
  additions: 1,
  deletions: 1,
};

test("View all lists the thread's files first, then the checkout's others, each once", () => {
  const all = withOtherFiles(
    [ours],
    [
      // The thread's own file, as git lists it too: it stays the thread's.
      {path: 'a.ts', lines: {additions: 9, deletions: 9}},
      {path: 'b.ts', lines: {additions: 3, deletions: 2}},
      // Partly staged: in both lists.
      {path: 'b.ts', lines: {additions: 1, deletions: 0}},
      // Binary.
      {path: 'c.png', lines: null},
    ],
  );

  assert.deepEqual(all, [
    ours,
    {path: 'b.ts', written: false, hunks: [], additions: 3, deletions: 2},
    {path: 'c.png', written: false, hunks: [], additions: 0, deletions: 0},
  ]);
});
