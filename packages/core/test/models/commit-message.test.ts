import assert from 'node:assert/strict';
import {test} from 'node:test';

import {MockLanguageModelV4} from 'ai/test';

import {cleanCommitMessage, generateCommitMessage} from '../../src/index.ts';

test('cleanCommitMessage strips fences and quotes, keeps a body', () => {
  assert.equal(
    cleanCommitMessage('```\nfix: Stop the crash\n\nWhy it broke.\n```'),
    'fix: Stop the crash\n\nWhy it broke.',
  );

  assert.equal(cleanCommitMessage('"feat: Add it"'), 'feat: Add it');
  assert.equal(cleanCommitMessage('  plain subject \n'), 'plain subject');
  // A quote inside the message is the message's own.
  assert.equal(
    cleanCommitMessage('fix: Handle "quoted" names'),
    'fix: Handle "quoted" names',
  );
});

test('generateCommitMessage sends the diff and recent subjects, returns the cleaned text', async () => {
  let prompt = '';
  const model = new MockLanguageModelV4({
    doGenerate: async opts => {
      prompt = JSON.stringify(opts.prompt);

      return {
        content: [{type: 'text', text: '```\nfeat: Add the panel\n```'}],
        finishReason: {unified: 'stop', raw: 'stop'},
        usage: {
          inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
          outputTokens: {total: 5, text: 5, reasoning: 0},
        },
        warnings: [],
      };
    },
  });

  const message = await generateCommitMessage({
    model,
    diff: '+const panel = 1;',
    recentSubjects: ['fix(core): Earlier change'],
  });

  assert.equal(message, 'feat: Add the panel');
  assert.ok(prompt.includes('+const panel = 1;'));
  assert.ok(prompt.includes('fix(core): Earlier change'));
});
