import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {CoreEvent, TurnRuntime} from '@n8n-loop/protocol';

import {
  emptyTranscript,
  reduce,
} from '../src/renderer/src/features/transcript/transcript-reducer.ts';

let seq = 0;
const ev = (e: object) => ({sessionId: 't1', seq: seq++, ...e}) as CoreEvent;
const done = () =>
  ev({
    type: 'turn.finished',
    status: 'completed',
    usage: {inputTokens: 0, outputTokens: 0},
  });

const runtime = (name: string, effort: string | null): TurnRuntime => ({
  model: {id: name, name, providerName: 'P'},
  effort,
  policy: 'auto',
  network: 'full',
  placement: 'local',
  subagentModel: null,
  observerModel: null,
  smallModel: null,
  memoryWatch: 'on',
  messageWhileRunning: 'steer',
});

test("a turn notes the model and effort it switched to, not the thread's first", () => {
  const t = reduce(emptyTranscript, {
    type: 'load',
    events: [
      ev({type: 'turn.started', text: 'a', runtime: runtime('Opus', 'high')}),
      done(),
      ev({type: 'turn.started', text: 'b'}),
      done(),
      // Only the policy changed: no note.
      ev({
        type: 'turn.started',
        text: 'c',
        runtime: {...runtime('Opus', 'high'), policy: 'yolo'},
      }),
      done(),
      ev({type: 'turn.started', text: 'd', runtime: runtime('Opus', 'low')}),
      done(),
    ],
  });

  const users = t.items.flatMap(i => (i.kind === 'user' ? [i] : []));
  assert.deepEqual(
    users.map(u => u.switchedTo),
    [undefined, undefined, undefined, {model: 'Opus', effort: 'low'}],
  );
});
