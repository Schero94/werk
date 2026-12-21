import assert from 'node:assert/strict';
import {test} from 'node:test';

import {evaluateCiRuns, resolveCiTargetSha} from './release-ci-gate.mjs';

const SHA = 'abc075eca0020ed460750705ecf4e2e9532aedb3';
const PARENT_SHA = '6f9afc0d00000000000000000000000000000000';
const BOT_EMAIL = '41898282+github-actions[bot]@users.noreply.github.com';

test('passes when any completed main-branch CI run for the commit succeeded', () => {
  const verdict = evaluateCiRuns(
    [
      {
        id: 2,
        head_sha: SHA,
        head_branch: 'main',
        status: 'completed',
        conclusion: 'cancelled',
        html_url: 'https://github.com/n8n-io/werk/actions/runs/2',
      },
      {
        id: 1,
        head_sha: SHA,
        head_branch: 'main',
        status: 'completed',
        conclusion: 'success',
        html_url: 'https://github.com/n8n-io/werk/actions/runs/1',
      },
    ],
    SHA,
  );

  assert.equal(verdict.ok, true);
  assert.equal(verdict.run.id, 1);
});

test('rejects when no CI runs exist for the commit', () => {
  const verdict = evaluateCiRuns([], SHA);
  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /No CI workflow run found/);
});

test('rejects when CI only ran on a non-main branch', () => {
  const verdict = evaluateCiRuns(
    [
      {
        id: 5,
        head_sha: SHA,
        head_branch: 'feat/something',
        status: 'completed',
        conclusion: 'success',
      },
    ],
    SHA,
  );

  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /No main-branch CI workflow run found/);
});

test('rejects when CI is still in progress', () => {
  const verdict = evaluateCiRuns(
    [
      {
        id: 3,
        head_sha: SHA,
        head_branch: 'main',
        status: 'in_progress',
        conclusion: null,
        html_url: 'https://github.com/n8n-io/werk/actions/runs/3',
      },
    ],
    SHA,
  );

  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /still in_progress/);
});

test('rejects when CI failed', () => {
  const verdict = evaluateCiRuns(
    [
      {
        id: 4,
        head_sha: SHA,
        head_branch: 'main',
        status: 'completed',
        conclusion: 'failure',
        html_url: 'https://github.com/n8n-io/werk/actions/runs/4',
      },
    ],
    SHA,
  );

  assert.equal(verdict.ok, false);
  assert.match(verdict.reason, /conclusion: failure/);
});

test('walks past an automated release version-bump commit to its parent', () => {
  const commits = {
    [SHA]: {
      subject: 'chore: release v0.1.94 [skip ci]',
      authorEmail: BOT_EMAIL,
      parents: [PARENT_SHA],
      files: ['apps/desktop/package.json'],
    },
    [PARENT_SHA]: {
      subject: 'fix(desktop): something real (#155)',
      authorEmail: 'dev@n8n.io',
      parents: ['0000000000000000000000000000000000000000'],
      files: ['apps/desktop/src/main/index.ts'],
    },
  };

  assert.equal(
    resolveCiTargetSha(SHA, sha => commits[sha]),
    PARENT_SHA,
  );
});

test('does not skip a [skip ci] commit that touched other files or came from a non-bot author', () => {
  const touchedCode = {
    [SHA]: {
      subject: 'chore: release v0.1.94 [skip ci]',
      authorEmail: BOT_EMAIL,
      parents: [PARENT_SHA],
      files: ['apps/desktop/package.json', 'apps/desktop/src/main/index.ts'],
    },
  };

  const humanAuthor = {
    [SHA]: {
      subject: 'chore: release v0.1.94 [skip ci]',
      authorEmail: 'dev@n8n.io',
      parents: [PARENT_SHA],
      files: ['apps/desktop/package.json'],
    },
  };

  assert.equal(
    resolveCiTargetSha(SHA, sha => touchedCode[sha]),
    SHA,
  );

  assert.equal(
    resolveCiTargetSha(SHA, sha => humanAuthor[sha]),
    SHA,
  );
});
