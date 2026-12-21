import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  githubBlocked,
  type ReviewComment,
} from '../src/renderer/src/features/changes/review.ts';

const head = 'a'.repeat(40);
const comment = (stage?: ReviewComment['stage']): ReviewComment => ({
  id: String(Math.random()),
  path: 'src/a.ts',
  ...(stage && {stage}),
  side: 'new',
  startLine: 3,
  endLine: 3,
  anchor: 3,
  code: 'x',
  text: 'nit',
});

test('a GitHub review is posted only from the branch view, on branch comments, at a known commit', () => {
  assert.equal(githubBlocked(7, true, head, [comment('branch')]), null);
  assert.match(
    githubBlocked(7, false, head, []) ?? '',
    /^Uncommitted changes aren't in the PR\. Switch to PR #7/,
  );

  assert.match(
    githubBlocked(7, true, head, [comment('branch'), comment()]) ?? '',
    /^1 comment is on uncommitted changes/,
  );

  assert.match(
    githubBlocked(7, true, head, [comment('staged'), comment('unstaged')]) ??
      '',
    /^2 comments are on uncommitted changes/,
  );

  assert.match(
    githubBlocked(7, true, null, []) ?? '',
    /^Couldn't read which commit/,
  );
});
