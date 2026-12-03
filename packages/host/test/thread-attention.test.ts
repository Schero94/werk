import assert from 'node:assert/strict';
import {test} from 'node:test';

import {ThreadAttention} from '../src/threads/thread-attention.ts';

function setup(focused: boolean, covered = false) {
  const threads = new Map<
    string,
    {unread?: boolean; interrupted?: boolean; failed?: boolean}
  >([
    ['a', {}],
    ['b', {interrupted: true}],
  ]);

  const store = {
    activeThreadId: 'a' as string | null,
    thread: (id: string) => threads.get(id) as never,
    updateThread: (id: string, patch: object) =>
      void threads.set(id, {...threads.get(id), ...patch}),
  };

  return {
    threads,
    store,
    attention: new ThreadAttention(
      store,
      () => focused,
      () => covered,
    ),
  };
}

test('a thread the user is looking at stays read; another turns unread', () => {
  const {threads, attention} = setup(true);

  assert.equal(attention.markUnread('a'), false);
  assert.equal(threads.get('a')?.unread, undefined);
  assert.equal(attention.markUnread('b'), true);
  assert.equal(threads.get('b')?.unread, true);
});

test('the open thread turns unread when the window is in the background', () => {
  const {threads, attention} = setup(false);

  assert.equal(attention.markUnread('a'), true);
  assert.equal(threads.get('a')?.unread, true);
});

test('the open thread turns unread while a page covers it', () => {
  const {threads, attention} = setup(true, true);

  assert.equal(attention.isWatching('a'), false);
  assert.equal(attention.markUnread('a'), true);
  assert.equal(threads.get('a')?.unread, true);
});

test('seeing a thread clears unread and interrupted, and says whether it changed', () => {
  const {threads, attention} = setup(true);

  assert.equal(attention.seen('a'), false);
  assert.equal(attention.seen(null), false);
  assert.equal(attention.seen('b'), true);
  assert.deepEqual(threads.get('b'), {
    unread: false,
    interrupted: false,
    failed: undefined,
  });
});

test('a turn that failed out of sight reads as failed until the thread is seen', () => {
  const {threads, attention} = setup(true);

  assert.equal(attention.markUnread('b', true), true);
  assert.equal(threads.get('b')?.failed, true);
  // News between turns (a command failing) leaves how the turn ended alone.
  attention.markUnread('b');
  assert.equal(threads.get('b')?.failed, true);
  // A later turn that ends well clears it.
  attention.markUnread('b', false);
  assert.equal(threads.get('b')?.failed, undefined);

  attention.markUnread('b', true);
  assert.equal(attention.seen('b'), true);
  assert.equal(threads.get('b')?.failed, undefined);
  // Failing while the user watches is no news: they see it in the transcript.
  assert.equal(attention.markUnread('a', true), false);
  assert.equal(threads.get('a')?.failed, undefined);
});
