import assert from 'node:assert/strict';
import {test} from 'node:test';

import {worktreeCopyPatterns} from '../src/host-api/types.ts';

test('a project copies the account-wide patterns, with its own added or in their place', () => {
  const global = ['.env*'];

  assert.deepEqual(worktreeCopyPatterns(global, undefined), ['.env*']);
  assert.deepEqual(
    worktreeCopyPatterns(global, {
      mode: 'add',
      patterns: ['config/local.yml', '.env*'],
    }),
    ['.env*', 'config/local.yml'],
  );

  assert.deepEqual(
    worktreeCopyPatterns(global, {mode: 'replace', patterns: ['.secrets']}),
    ['.secrets'],
  );

  assert.deepEqual(
    worktreeCopyPatterns(global, {mode: 'replace', patterns: []}),
    [],
  );

  // A plain list, saved before there was an account-wide setting, replaces it.
  assert.deepEqual(worktreeCopyPatterns(global, ['.npmrc']), ['.npmrc']);
});
