import type {ExtraTools} from '@n8n-loop/core';
import {
  type AutomationRun,
  type AutomationsView,
  describeSchedule,
  runNumber,
} from '@n8n-loop/protocol/host-api/automations';

/** Fixed, so it can sit in the system prompt of every thread; whether a thread is a run is in its context. */
const SECTION = `Automations are tasks the user saved to run on a schedule. Each run is a new thread that starts with the automation's saved prompt, worked by you like any other task. When the context says this thread is a run:
- The saved prompt is all the instruction there is, and it is the user asking: do what it asks for, including what it sends or changes in outside services, and nothing outward-facing beyond that.
- Don't stop to ask. A question or an approval left waiting holds this run up, and the automation's next runs are skipped until the user comes back. When something is unclear, take the reading that can do the least harm, finish the rest of the task, and say in your reply what you left and why. Ask only when either way of going on would do harm.
- You remember nothing of earlier runs but what the context says of the last one, long-term memory, and what those runs left in the workspace and in the services themselves. Look there for what was already done before doing it again, and leave what the next run will need where it will find it.`;

const day = (at: number) =>
  new Date(at).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });

function howItEnded(run: AutomationRun): string {
  switch (run.outcome) {
    case 'done':
      return 'finished';
    case 'failed':
      return run.error ? `failed (${run.error})` : 'failed';
    case 'stopped':
      return 'was stopped by the user';
    case 'interrupted':
      return 'was cut short when the app closed';
    case 'skipped':
      return 'was skipped, because the run before it was still going';
    case null:
      return 'is still going';
  }
}

function howItStarted(run: AutomationRun): string {
  if (run.manual)
    return 'started by the user with Run now, so they may be watching';
  if (run.caughtUp)
    return 'started late, because it was due while the app was closed. Nobody is watching';

  return 'started on its schedule. Nobody is watching';
}

/**
 * What a run is told about itself: which automation, how it was started, and how the run before it went. Empty for a
 * thread that isn't a run, and once the run has ended: a later message in its thread is the user, in a conversation.
 */
export function automationRunContext(
  {automations, runs}: AutomationsView,
  threadId: string,
): string {
  const run = runs.find(r => r.threadId === threadId);
  if (!run || run.finishedAt !== null) return '';
  const automation = automations.find(a => a.id === run.automationId);
  if (!automation) return '';
  const n = runNumber(runs, automation.id, threadId);
  const schedule = describeSchedule(automation.schedule);

  const started = howItStarted(run);

  const last = runs
    .filter(
      r =>
        r.automationId === automation.id &&
        r.id !== run.id &&
        r.startedAt <= run.startedAt,
    )
    .toSorted((a, b) => b.startedAt - a.startedAt)[0];

  return [
    `This thread is run${n ? ` ${n}` : ''} of the automation "${automation.name}" (${schedule.charAt(0).toLowerCase()}${schedule.slice(1)}), ${started}.`,
    last
      ? `Its last run, on ${day(last.startedAt)}, ${howItEnded(last)}.${last.summary ? ` It reported: "${last.summary}"` : ''}`
      : 'It has not run before.',
  ].join('\n');
}

/** What every thread is told about automation runs, and what a run is told about its own. No tools. */
export function automationRunGuidance(
  view: () => AutomationsView,
  threadId: string,
): ExtraTools {
  return {
    tools: {},
    sections: [
      {
        slot: 'automation',
        title: 'Automation runs',
        body: SECTION,
        refreshContext: async () => automationRunContext(view(), threadId),
      },
    ],
  };
}
