import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  askToComment,
  githubBlocked,
  newComment,
  type ReviewComment,
  viewOf,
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

const askedOn = (view: ReturnType<typeof viewOf>) => ({
  id: 'q1',
  question: 'Why this?',
  side: 'new' as const,
  startLine: 4,
  endLine: 5,
  anchor: 5,
  code: 'x',
  answer: 'Because.',
  ...view,
});

test('a comment made from a question in the branch view can go to the PR', () => {
  const ask = askedOn(viewOf({stage: 'branch', base: 'origin/main', head}));
  const onBranch = askToComment(ask, 'src/a.ts');

  assert.equal(onBranch.stage, 'branch');
  assert.equal(onBranch.base, 'origin/main');
  assert.equal(onBranch.head, head);
  assert.equal(onBranch.startLine, 4);
  assert.equal(githubBlocked(7, true, head, [onBranch]), null);
});

test('a question asked on uncommitted lines stays uncommitted when made a comment from the branch view', () => {
  // Asked in the uncommitted view, on lines 4-5 of a file the PR changes too; the branch view is open by the time
  // the answer becomes a comment. The PR's lines 4-5 are other code, so the comment must not be able to go there.
  const ask = askedOn(viewOf(undefined));
  assert.equal(ask.stage, undefined);

  const made = askToComment(ask, 'src/a.ts');
  assert.equal(made.stage, undefined);
  assert.equal(made.base, undefined);
  assert.match(
    githubBlocked(7, true, head, [made]) ?? '',
    /^1 comment is on uncommitted changes/,
  );
});

test('a comment made on an earlier commit of the branch is kept off the PR', () => {
  const earlier = 'b'.repeat(40);
  const fromAsk = askToComment(
    askedOn(viewOf({stage: 'branch', base: 'origin/main', head: earlier})),
    'src/a.ts',
  );

  const drafted = newComment(
    {
      path: 'src/a.ts',
      side: 'new',
      startLine: 1,
      endLine: 1,
      anchor: 1,
      code: 'y',
      text: 'nit',
    },
    {stage: 'branch', base: 'origin/main', head: earlier},
  );

  assert.equal(drafted.head, earlier);
  assert.match(
    githubBlocked(7, true, head, [fromAsk]) ?? '',
    /^1 comment was made on an earlier commit/,
  );

  assert.match(
    githubBlocked(7, true, head, [fromAsk, drafted]) ?? '',
    /^2 comments were made on an earlier commit/,
  );

  assert.equal(githubBlocked(7, true, earlier, [fromAsk, drafted]), null);
  // Comments saved before heads were recorded still go.
  assert.equal(githubBlocked(7, true, head, [comment('branch')]), null);
});
