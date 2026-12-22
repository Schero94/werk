import assert from 'node:assert/strict';
import {test} from 'node:test';

import {createInterviewFlow} from '../src/renderer/src/features/feedback/interview-flow.ts';

function setup() {
  const events: {event: string; properties: unknown; id: string}[] = [];
  const flow = createInterviewFlow((event, properties, id) =>
    events.push({event: event.replace('user_interview_', ''), properties, id}),
  );

  return {
    flow,
    events,
    names: () => events.map(e => e.event),
    ids: () => new Set(events.map(e => e.id)).size,
  };
}

test('signing up from the notice is one funnel under one ID', () => {
  const {flow, events, names, ids} = setup();
  flow.promptShown();
  flow.formOpened('prompt');
  flow.promptDismissed('closed'); // The notice goes as the form opens.
  flow.submitting();
  flow.completed();
  flow.formClosed();

  assert.deepEqual(names(), ['prompt_shown', 'form_opened', 'form_completed']);
  assert.deepEqual(events.at(-1)?.properties, {source: 'prompt'});
  assert.equal(ids(), 1);
});

test('No thanks counts once, apart from closing the notice', () => {
  const {flow, events, names} = setup();
  flow.promptShown();
  flow.promptDismissed('no_thanks');
  flow.promptDismissed('closed');

  assert.deepEqual(names(), ['prompt_shown', 'prompt_dismissed']);
  assert.deepEqual(events[1]?.properties, {how: 'no_thanks'});
});

test('leaving the form is abandoning it, and the next try has its own ID', () => {
  const {flow, events, names, ids} = setup();
  flow.formOpened('feedback');
  flow.submitting();
  flow.submitFailed();
  flow.formClosed();
  flow.formClosed();
  flow.formOpened('feedback');

  assert.deepEqual(names(), ['form_opened', 'form_abandoned', 'form_opened']);
  assert.deepEqual(events[1]?.properties, {
    source: 'feedback',
    submit_failed: true,
  });

  assert.equal(ids(), 2);
});

test('closing while the sign-up is being sent waits for its result', () => {
  const sent = setup();
  sent.flow.formOpened('feedback');
  sent.flow.submitting();
  sent.flow.formClosed();
  sent.flow.completed();
  assert.deepEqual(sent.names(), ['form_opened', 'form_completed']);

  const failed = setup();
  failed.flow.formOpened('feedback');
  failed.flow.submitting();
  failed.flow.formClosed();
  failed.flow.submitFailed();
  assert.deepEqual(failed.names(), ['form_opened', 'form_abandoned']);
});
