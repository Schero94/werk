import assert from 'node:assert/strict';
import {test} from 'node:test';

import {
  classifyEmptyReply,
  decideEmptyRetry,
  emptyReplyMessage,
  ERROR_RETRY_DELAYS_MS,
  sleepAbortable,
} from '../../src/control/loop/empty-reply.ts';

test('classifyEmptyReply distinguishes malformed calls, transient errors, and generic empties', () => {
  assert.equal(classifyEmptyReply('MALFORMED_FUNCTION_CALL'), 'malformed');
  assert.equal(classifyEmptyReply('error'), 'error');
  assert.equal(classifyEmptyReply('ERROR'), 'error');
  assert.equal(classifyEmptyReply('stop'), 'empty');
  assert.equal(classifyEmptyReply(undefined), 'empty');
});

test('transient error empty replies retry twice with backoff and no steering hint', () => {
  const first = decideEmptyRetry('error', 0);
  assert.equal(first.retry, true);
  assert.equal(first.delayMs, ERROR_RETRY_DELAYS_MS[0]);
  assert.equal(first.hint, undefined);

  const second = decideEmptyRetry('error', 1);
  assert.equal(second.retry, true);
  assert.equal(second.delayMs, ERROR_RETRY_DELAYS_MS[1]);
  assert.equal(second.hint, undefined);

  const third = decideEmptyRetry('error', 2);
  assert.equal(third.retry, false);
  assert.equal(third.delayMs, 0);
});

test('thinking-only empty replies get a targeted hint and two retries, while silent stops get one', () => {
  const silent1 = decideEmptyRetry('stop', 0, {hadReasoning: false});
  assert.equal(silent1.retry, true);
  assert.match(silent1.hint ?? '', /no text and no tool calls/i);
  assert.equal(decideEmptyRetry('stop', 1, {hadReasoning: false}).retry, false);

  const thinking1 = decideEmptyRetry('stop', 0, {hadReasoning: true});
  assert.equal(thinking1.retry, true);
  assert.match(thinking1.hint ?? '', /internal thinking/i);
  assert.equal(decideEmptyRetry('stop', 1, {hadReasoning: true}).retry, true);
  assert.equal(decideEmptyRetry('stop', 2, {hadReasoning: true}).retry, false);
});

test('emptyReplyMessage formats attempts clearly', () => {
  assert.match(emptyReplyMessage('error', 2), /twice.*finish reason: error/);
  assert.match(emptyReplyMessage('error', 3), /3 times.*finish reason: error/);
});

test('sleepAbortable rejects immediately when aborted', async () => {
  const ac = new AbortController();
  const promise = sleepAbortable(60_000, ac.signal);
  ac.abort();
  await assert.rejects(promise, /aborted/);
});
