import assert from 'node:assert/strict';
import {test} from 'node:test';

import {evaluateCiRuns} from './release-ci-gate.mjs';

const SHA = 'abc075eca0020ed460750705ecf4e2e9532aedb3';

test('passes when any completed CI run for the commit succeeded', () => {
  const verdict = evaluateCiRuns(
    [
      {
        id: 2,
        status: 'completed',
        conclusion: 'cancelled',
        html_url: 'https://github.com/n8n-io/werk/actions/runs/2',
      },
      {
        id: 1,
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

test('rejects when CI is still in progress', () => {
  const verdict = evaluateCiRuns(
    [
      {
        id: 3,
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
