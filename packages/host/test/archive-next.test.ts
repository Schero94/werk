import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {ThreadMeta} from '../src/stores/workspace-store.ts';
import {threadAfter, threadBefore} from '../src/threads/sidebar-order.ts';

const thread = (
  id: string,
  createdAt: number,
  extra: Partial<ThreadMeta> = {},
): ThreadMeta => ({
  id,
  projectId: 'p',
  title: id,
  createdAt,
  updatedAt: createdAt,
  worktreeId: null,
  placement: 'local',
  ...extra,
});

const skipped = [
  thread('other-worktree', 2.5, {worktreeId: 'w'}),
  thread('cloud', 2.4, {placement: 'cloud'}),
  thread('archived', 2.2, {archivedAt: 1}),
  thread('run', 2.1, {automationId: 'a'}),
];

test('the thread before is the next newer one in the same place', () => {
  const open = thread('open', 2);
  const threads = [thread('newest', 4), thread('prev', 3), ...skipped, open];

  assert.equal(threadBefore(threads, open)?.id, 'prev');
});

test('the thread after is the next older one in the same place', () => {
  const open = thread('open', 3);
  const threads = [open, ...skipped, thread('next', 2), thread('older', 1)];

  assert.equal(threadAfter(threads, open)?.id, 'next');
});

test('the top thread has nothing before it, the last nothing after', () => {
  const top = thread('top', 2);
  const last = thread('last', 1);
  assert.equal(threadBefore([top, last], top), undefined);
  assert.equal(threadAfter([top, last], last), undefined);
});

test('an automation run has no neighbours', () => {
  const run = thread('run', 2, {automationId: 'a'});
  const threads = [thread('newer', 3), run, thread('older', 1)];
  assert.equal(threadBefore(threads, run), undefined);
  assert.equal(threadAfter(threads, run), undefined);
});
