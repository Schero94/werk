import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {
  Automation,
  AutomationRun,
} from '@n8n-loop/protocol/host-api/automations';

import {
  automationRunContext,
  automationRunGuidance,
} from '../src/automations/automation-run.ts';

/** Tuesday 10 March 2026, 09:00 local time. */
const NINE = new Date(2026, 2, 10, 9, 0).getTime();
const DAY = 24 * 60 * 60_000;

const automation: Automation = {
  id: 'a1',
  name: 'Morning digest',
  prompt: 'Summarise what changed overnight.',
  projectId: 'p1',
  modelId: null,
  policy: 'ask',
  mcpServers: null,
  schedule: {kind: 'weekdays', time: '09:00'},
  enabled: true,
  notify: true,
  createdAt: 0,
  updatedAt: 0,
  nextRunAt: null,
  lastRunAt: null,
};

const run = (over: Partial<AutomationRun>): AutomationRun => ({
  id: 'r',
  automationId: 'a1',
  threadId: null,
  startedAt: NINE,
  finishedAt: null,
  outcome: null,
  summary: null,
  error: null,
  manual: false,
  caughtUp: false,
  ...over,
});

test('a run is told which automation it is, how it started and how the last run went', () => {
  const runs = [
    run({id: 'r2', threadId: 't2'}),
    run({
      id: 'r1',
      threadId: 't1',
      startedAt: NINE - DAY,
      finishedAt: NINE - DAY + 1,
      outcome: 'done',
      summary: 'Opened 2 issues for the failed nightly builds.',
    }),
  ];

  const text = automationRunContext({automations: [automation], runs}, 't2');
  assert.match(
    text,
    /^This thread is run 2 of the automation "Morning digest" \(every weekday at .*\), started on its schedule\. Nobody is watching\.\n/,
  );

  assert.match(
    text,
    /Its last run, on Monday, March 9, finished\. It reported: "Opened 2 issues for the failed nightly builds\."$/,
  );
});

test('a first run started by hand says so, and a failed last run says why', () => {
  const first = automationRunContext(
    {
      automations: [automation],
      runs: [run({threadId: 't1', manual: true})],
    },
    't1',
  );

  assert.match(first, /started by the user with Run now/);
  assert.match(first, /It has not run before\.$/);

  const afterFailure = automationRunContext(
    {
      automations: [automation],
      runs: [
        run({id: 'r2', threadId: 't2', caughtUp: true}),
        run({
          id: 'r1',
          startedAt: NINE - DAY,
          finishedAt: NINE - DAY,
          outcome: 'failed',
          error: 'Its model was removed from Settings.',
        }),
      ],
    },
    't2',
  );

  assert.match(afterFailure, /started late/);
  assert.match(
    afterFailure,
    /failed \(Its model was removed from Settings\.\)\.$/,
  );
});

test("a thread that isn't a run, or whose run has ended, is told nothing", async () => {
  const view = {
    automations: [automation],
    runs: [run({threadId: 't1', finishedAt: NINE + 1, outcome: 'done'})],
  };

  assert.equal(automationRunContext(view, 't1'), '');
  assert.equal(automationRunContext(view, 'other'), '');

  // Every thread gets the same guidance in its system prompt, whether or not it's a run.
  const section = automationRunGuidance(() => view, 'other').sections?.[0];
  assert.match(section?.body ?? '', /Don't stop to ask/);
  assert.equal(await section?.refreshContext?.(), '');
});
