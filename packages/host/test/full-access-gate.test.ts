import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {ApprovalPolicy} from '@n8n-werk/protocol';

import {fullAccessGate} from '../src/full-access-gate.ts';

type Ctx = Parameters<typeof fullAccessGate>[0];

const bot = {id: 'b1', threadId: 'bot-thread', projectId: 'bot-place'};

const threads: Record<string, {startedBy?: string; privateTo?: string}> = {
  mine: {},
  child: {startedBy: 'mine'},
  'bot-thread': {},
  'bot-private': {privateTo: 'b1'},
  'bot-visible': {startedBy: 'bot-thread'},
};

const ctx = {
  store: {thread: (id: string) => threads[id]},
  bots: {
    all: () => [bot],
    ofProject: (id: string) => (id === bot.projectId ? bot : undefined),
    ofThread: (id: string) => (id === bot.threadId ? bot : undefined),
  },
} as unknown as Ctx;

const decide = async (
  threadId: string,
  policy: ApprovalPolicy,
  gate: object = {},
) => {
  const projectId = threadId === bot.threadId ? bot.projectId : 'p1';
  const result = await fullAccessGate(ctx, projectId, threadId).gate!(
    {policy} as never,
    {decision: 'ask', action: {kind: 'app'}, ...gate} as never,
  );

  return result?.decision;
};

test('only Full access skips the card for app changes', async () => {
  for (const id of ['mine', 'child']) {
    assert.equal(await decide(id, 'yolo'), 'allow');
    for (const policy of ['read-only', 'ask', 'auto'] as const)
      assert.equal(await decide(id, policy), 'ask');
  }
});

test('Full access keeps cards the user has to fill in, other kinds of cards, and refusals', async () => {
  assert.equal(await decide('mine', 'yolo', {needsUser: true}), 'ask');
  assert.equal(await decide('mine', 'yolo', {decision: 'deny'}), 'deny');
  assert.equal(
    await decide('mine', 'yolo', {action: {kind: 'question'}}),
    'ask',
  );
});

test('bots and the threads they start keep asking with Full access', async () => {
  for (const id of ['bot-thread', 'bot-private', 'bot-visible']) {
    assert.equal(await decide(id, 'yolo'), 'ask', id);
    // What already ran without a card still does.
    assert.equal(await decide(id, 'yolo', {decision: 'allow'}), 'allow', id);
  }
});
