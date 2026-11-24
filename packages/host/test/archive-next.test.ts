import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {ThreadMeta} from '../src/stores/workspace-store.ts';
import {threadAfterArchive} from '../src/threads/sidebar-order.ts';

const thread = (
  id: string,
  updatedAt: number,
  extra: Partial<ThreadMeta> = {},
): ThreadMeta => ({
  id,
  projectId: 'p',
  title: id,
  createdAt: 0,
  updatedAt,
  worktreeId: null,
  placement: 'local',
  ...extra,
});

const skipped = [
  thread('other-project', 2.5, {projectId: 'q'}),
  thread('archived', 2.2, {archivedAt: 1}),
  thread('run', 2.1, {automationId: 'a'}),
  thread('review', 2.05, {reviewOf: 'x'}),
  thread('bot-own', 2.02, {privateTo: 'bot'}),
];

test('the thread below opens: the next less recently active one in the project', () => {
  const open = thread('open', 3);
  const threads = [
    thread('above', 4),
    open,
    ...skipped,
    thread('below', 2),
    thread('older', 1),
  ];

  assert.equal(threadAfterArchive(threads, open)?.id, 'below');
});

test('worktree and cloud threads are in the same list', () => {
  const open = thread('open', 3);
  const threads = [open, thread('cloud', 2, {placement: 'cloud'})];
  assert.equal(threadAfterArchive(threads, open)?.id, 'cloud');
});

test('the last thread falls back to the one above, the only one to none', () => {
  const top = thread('top', 2);
  const last = thread('last', 1);
  assert.equal(threadAfterArchive([top, last], last)?.id, 'top');
  assert.equal(threadAfterArchive([top], top), undefined);
});

test('an automation run has no neighbours', () => {
  const run = thread('run', 2, {automationId: 'a'});
  const threads = [thread('newer', 3), run, thread('older', 1)];
  assert.equal(threadAfterArchive(threads, run), undefined);
});
