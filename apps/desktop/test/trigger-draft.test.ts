import assert from 'node:assert/strict';
import test from 'node:test';

import type {
  BotTrigger,
  BotTriggerInput,
} from '@n8n-loop/protocol/host-api/triggers';

import {
  appEventDraft,
  readTrigger,
  triggerDraft,
} from '../src/renderer/src/features/bots/trigger-draft';

const identity = {
  name: 'library',
  account: 'a'.repeat(64),
  event: 'book.returned',
};

const common = {
  id: 'trigger',
  prompt: 'Summarize the return',
  enabled: false,
  gather: 15,
};

const saved: BotTrigger = {
  ...common,
  when: {
    source: 'mcp',
    ...identity,
    arguments: {filters: {branches: ['north', 'west']}},
    recovery: {
      key: 'bookId',
      snapshot: {
        tool: 'list_returns',
        arguments: {limit: 10},
        rows: 'items',
        key: 'id',
        where: {returned: true},
        page: {next: 'cursor', before: 'before'},
      },
    },
  },
  health: 'Pending',
  fired: 4,
  lastFiredAt: 123,
};

test('app trigger edits retain the exact subscription, id, gather and toggle, not host status', () => {
  assert.deepEqual(readTrigger(triggerDraft(saved)), {
    input: {...common, when: saved.when},
  });
});

test('switching accounts starts with empty arguments and no recovery', () => {
  const event = {
    ...identity,
    account: 'b'.repeat(64),
    inputSchema: {type: 'object'},
  };

  const when = appEventDraft(event);

  assert.deepEqual(readTrigger({...triggerDraft(saved), when}), {
    input: {
      ...common,
      when: {source: 'mcp', ...identity, account: event.account, arguments: {}},
    },
  });
});

test('invalid JSON, non-object arguments and incomplete recovery never save stale values', () => {
  const draft = triggerDraft(saved);
  assert.equal(draft.when.source, 'mcp');

  for (const patch of [
    {argumentsText: '{'},
    {argumentsText: '[]'},
    {argumentsText: 'null'},
    {recoveryText: '{'},
    {recoveryText: '{}'},
    {recoveryText: 'null'},
  ]) {
    const result = readTrigger({...draft, when: {...draft.when, ...patch}});
    assert.ok('error' in result && result.error);
  }
});

test('existing Loop fields still round-trip', () => {
  const input: BotTriggerInput = {
    ...common,
    when: {
      source: 'loop',
      event: 'thread.finished',
      match: {status: ['failed']},
    },
  };

  assert.deepEqual(readTrigger(triggerDraft(input)), {input});
});
