import assert from 'node:assert/strict';
import {test} from 'node:test';

import {MockLanguageModelV4} from 'ai/test';

import {
  generatePullRequest,
  parsePullRequestSuggestion,
} from '../../src/index.ts';

test('parsePullRequestSuggestion splits title and body and strips wrappers', () => {
  assert.deepEqual(
    parsePullRequestSuggestion(
      '```markdown\nAdd branch picker to PR form\n\nReuses CompareBase so the PR target stays synced.\n```',
    ),
    {
      title: 'Add branch picker to PR form',
      body: 'Reuses CompareBase so the PR target stays synced.',
    },
  );

  assert.deepEqual(
    parsePullRequestSuggestion(
      'Title: Fix crash on empty repo\n\nDescription:\n- Guard null branch\n- Add fallback',
    ),
    {
      title: 'Fix crash on empty repo',
      body: '- Guard null branch\n- Add fallback',
    },
  );

  assert.deepEqual(parsePullRequestSuggestion('   '), {title: '', body: ''});
});

test('generatePullRequest sends branch, base, commits, and diff, returning parsed title and body', async () => {
  let prompt = '';
  const model = new MockLanguageModelV4({
    doGenerate: async opts => {
      prompt = JSON.stringify(opts.prompt);

      return {
        content: [
          {
            type: 'text',
            text: 'Add PR suggestion\n\nGenerates a title and summary from branch commits.',
          },
        ],
        finishReason: {unified: 'stop', raw: 'stop'},
        usage: {
          inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
          outputTokens: {total: 12, text: 12, reasoning: 0},
        },
        warnings: [],
      };
    },
  });

  const draft = await generatePullRequest({
    model,
    branch: 'feat/pr-suggest',
    base: 'main',
    commits: ['Add generatePullRequest'],
    diff: '+export function generatePullRequest() {}',
  });

  assert.deepEqual(draft, {
    title: 'Add PR suggestion',
    body: 'Generates a title and summary from branch commits.',
  });

  assert.ok(prompt.includes('feat/pr-suggest'));
  assert.ok(prompt.includes('main'));
  assert.ok(prompt.includes('Add generatePullRequest'));
  assert.ok(prompt.includes('+export function generatePullRequest() {}'));
});
