import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';

import {
  latestThreadIn,
  openPlace,
  samePlace,
} from '../src/renderer/src/lib/places.ts';

const t = (
  id: string,
  updatedAt: number,
  extra: Partial<ThreadSummary> = {},
): ThreadSummary => ({
  id,
  projectId: 'p',
  worktreeId: null,
  placement: 'local',
  title: id,
  createdAt: 0,
  updatedAt,
  status: 'idle',
  archivedAt: null,
  unread: false,
  interrupted: false,
  ...extra,
});

test('the latest thread is the newest one the sidebar lists there', () => {
  const threads = [
    t('old', 1),
    t('archived', 9, {archivedAt: 9}),
    t('run', 8, {automationId: 'a'}),
    t('new', 5),
    t('other-project', 7, {projectId: 'q'}),
    t('worktree', 6, {worktreeId: 'w'}),
  ];

  assert.equal(
    latestThreadIn(threads, {projectId: 'p', worktreeId: null})?.id,
    'new',
  );

  assert.equal(
    latestThreadIn(threads, {projectId: 'p', worktreeId: 'w'})?.id,
    'worktree',
  );

  assert.equal(
    latestThreadIn(threads, {projectId: 'r', worktreeId: null}),
    null,
  );
});

test("a main checkout is one per placement; a worktree's placement doesn't matter", () => {
  const threads = [
    t('local', 1),
    t('cloud', 2, {placement: 'cloud'}),
    t('cloud-wt', 3, {placement: 'cloud', worktreeId: 'w'}),
  ];

  assert.equal(
    latestThreadIn(threads, {projectId: 'p', worktreeId: null})?.id,
    'local',
  );

  assert.equal(
    latestThreadIn(threads, {
      projectId: 'p',
      worktreeId: null,
      placement: 'cloud',
    })?.id,
    'cloud',
  );

  assert.equal(
    latestThreadIn(threads, {projectId: 'p', worktreeId: 'w'})?.id,
    'cloud-wt',
  );

  assert.ok(
    samePlace(
      {projectId: 'p', worktreeId: 'w', placement: 'cloud'},
      {projectId: 'p', worktreeId: 'w'},
    ),
  );

  assert.ok(
    !samePlace(
      {projectId: 'p', worktreeId: null, placement: 'cloud'},
      {projectId: 'p', worktreeId: null},
    ),
  );
});

test('opening a place goes to its latest thread, or starts one there', async () => {
  const calls: unknown[][] = [];
  (globalThis as {window?: unknown}).window = {
    dispatchEvent: () => true,
    n8nLoop: {
      openThread: async (...a: unknown[]) => void calls.push(['open', ...a]),
      newThread: async (...a: unknown[]) => void calls.push(['new', ...a]),
    },
  };

  await openPlace([t('a', 1)], {projectId: 'p', worktreeId: null});
  await openPlace([t('a', 1)], {
    projectId: 'p',
    worktreeId: null,
    placement: 'cloud',
  });

  await openPlace([], {projectId: 'p', worktreeId: 'w'});

  assert.deepEqual(calls, [
    ['open', 'a'],
    ['new', 'p', undefined, 'cloud'],
    ['new', 'p', 'w', undefined],
  ]);
});
