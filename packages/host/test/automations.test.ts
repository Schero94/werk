import assert from 'node:assert/strict';
import {existsSync, mkdtempSync, readdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';
import type {AutomationInput} from '@n8n-loop/protocol/host-api/automations';

import {AutomationScheduler} from '../src/automations/automations.ts';
import {passthroughImages} from '../src/env.ts';
import {saveAttachment} from '../src/threads/attachments.ts';

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Tuesday 10 March 2026, 08:00 local time. */
const MORNING = new Date(2026, 2, 10, 8, 0).getTime();

const input: AutomationInput = {
  name: 'Morning digest',
  prompt: 'Summarise what changed overnight.',
  projectId: 'p1',
  modelId: null,
  policy: 'ask',
  mcpServers: ['linear'],
  schedule: {kind: 'daily', time: '09:00'},
  enabled: true,
  notify: true,
};

function setup(dataDir = mkdtempSync(join(tmpdir(), 'automations-'))) {
  const state = {
    now: MORNING,
    started: [] as string[],
    busy: new Set<string>(),
    events: new Map<string, CoreEvent[]>(),
    unread: [] as string[],
    notes: [] as {title: string; body: string}[],
    failStart: null as string | null,
    changes: 0,
  };

  const make = (): AutomationScheduler => {
    const s: AutomationScheduler = new AutomationScheduler({
      dataDir,
      now: () => state.now,
      projectExists: id => id === 'p1',
      startRun: () => {
        if (state.failStart) throw new Error(state.failStart);
        const id = `t${state.started.length + 1}`;
        state.started.push(id);
        state.busy.add(id);

        return id;
      },
      busy: id => state.busy.has(id),
      threadExists: id => state.events.has(id) || state.started.includes(id),
      events: id => state.events.get(id) ?? [],
      automationOf: id =>
        state.started.includes(id) ? s.view().automations[0]?.id : undefined,
      saveFile: (dir, file) => saveAttachment(dir, file, passthroughImages),
      markUnread: id => state.unread.push(id),
      notify: n => state.notes.push(n),
      changed: () => state.changes++,
    });

    return s;
  };

  return {state, make, dataDir};
}

/** A finished turn in thread `id`, as its events. */
function finish(
  state: ReturnType<typeof setup>['state'],
  id: string,
  text: string,
  status: 'completed' | 'failed' = 'completed',
): CoreEvent {
  const done: CoreEvent = {
    sessionId: id,
    seq: 3,
    type: 'turn.finished',
    status,
    usage: {inputTokens: 1, outputTokens: 1},
    ...(status === 'failed' && {error: 'Model overloaded.'}),
  } as CoreEvent;

  state.events.set(id, [
    {sessionId: id, seq: 0, type: 'turn.started', text: 'go'},
    {sessionId: id, seq: 1, type: 'tool.started', callId: 'c', tool: 'read'},
    {sessionId: id, seq: 2, type: 'assistant.delta', text: `## ${text}\nmore`},
    done,
  ]);

  state.busy.delete(id);

  return done;
}

test('runs when due, once, and moves on to the next day', () => {
  const {state, make} = setup();
  const s = make();
  const a = s.save(null, input);
  assert.equal(a.nextRunAt, new Date(2026, 2, 10, 9, 0).getTime());

  s.tick();
  assert.deepEqual(state.started, []);

  state.now = MORNING + HOUR + 10_000;
  s.tick();
  s.tick();
  assert.deepEqual(state.started, ['t1']);

  const after = s.view().automations[0]!;
  assert.equal(after.nextRunAt, new Date(2026, 2, 11, 9, 0).getTime());
  assert.equal(s.view().runs[0]?.caughtUp, false);
});

test('a run missed while the app was closed runs once on launch', () => {
  const {state, make} = setup();
  make().save(null, input);

  // Closed for three days; opens on Friday at noon.
  state.now = new Date(2026, 2, 13, 12, 0).getTime();
  const s = make();
  s.tick();
  s.tick();

  assert.deepEqual(state.started, ['t1']);
  assert.equal(s.view().runs[0]?.caughtUp, true);
  assert.equal(
    s.view().automations[0]?.nextRunAt,
    new Date(2026, 2, 14, 9, 0).getTime(),
  );
});

test('a run due while the last one is still going is skipped', () => {
  const {state, make} = setup();
  const s = make();
  s.save(null, {...input, schedule: {kind: 'hourly', minute: 0}});

  state.now = MORNING + HOUR;
  s.tick();
  state.now += HOUR;
  s.tick();

  assert.deepEqual(state.started, ['t1']);
  const [latest] = s.view().runs;
  assert.equal(latest?.outcome, 'skipped');
  assert.throws(() => s.runNow(s.view().automations[0]!.id), /still going/);
});

test('run now anyway starts another run beside one still going', () => {
  const {state, make} = setup();
  const s = make();
  const a = s.save(null, input);

  s.runNow(a.id);
  assert.throws(() => s.runNow(a.id), /still going/);
  s.runNow(a.id, true);

  assert.equal(state.started.length, 2);
});

test('a turn ending closes the run with its answer and notifies', () => {
  const {state, make} = setup();
  const s = make();
  const a = s.save(null, input);
  const thread = s.runNow(a.id)!;

  s.onThreadEvent(thread, finish(state, thread, 'Three PRs merged'));

  const [run] = s.view().runs;
  assert.equal(run?.outcome, 'done');
  assert.equal(run?.summary, 'Three PRs merged');
  assert.ok(run?.finishedAt);
  assert.deepEqual(state.notes.at(-1), {
    title: 'Morning digest',
    body: 'Three PRs merged',
    threadId: thread,
  });
});

test('a failed turn and a run waiting on the user', () => {
  const {state, make} = setup();
  const s = make();
  const a = s.save(null, input);
  const thread = s.runNow(a.id)!;

  s.onThreadEvent(thread, {
    sessionId: thread,
    seq: 2,
    type: 'approval.request',
    requestId: 'r',
    action: {kind: 'exec', command: 'git push'},
  } as CoreEvent);

  assert.deepEqual(state.unread, [thread]);
  assert.match(state.notes.at(-1)!.body, /Needs you/);

  s.onThreadEvent(thread, finish(state, thread, 'x', 'failed'));
  assert.equal(s.view().runs[0]?.outcome, 'failed');
  assert.equal(s.view().runs[0]?.error, 'Model overloaded.');
});

test("a run that can't start is recorded as failed, with no thread", () => {
  const {state, make} = setup();
  const s = make();
  const a = s.save(null, input);
  state.failStart = 'There is no model to run it on.';

  assert.equal(s.runNow(a.id), null);
  const [run] = s.view().runs;
  assert.equal(run?.outcome, 'failed');
  assert.equal(run?.threadId, null);
  assert.match(run?.error ?? '', /no model/);
});

test('runs left open by a quit are closed as interrupted on launch', () => {
  const {state, make} = setup();
  const s = make();
  s.runNow(s.save(null, input).id);
  state.busy.clear();

  const again = make();
  again.start();
  again.stop();
  assert.equal(again.view().runs[0]?.outcome, 'interrupted');
});

test('turned off: never due; unknown project refused', () => {
  const {state, make} = setup();
  const s = make();
  const a = s.save(null, {...input, enabled: false});
  assert.equal(a.nextRunAt, null);
  state.now += 2 * 24 * HOUR;
  s.tick();
  assert.deepEqual(state.started, []);
  assert.throws(() => s.save(null, {...input, projectId: 'gone'}), /Project/);
});

test('files: saved with it, kept by id, removed when dropped or deleted', () => {
  const {make} = setup();
  const s = make();
  const file = (name: string) => ({
    name,
    mediaType: 'text/plain',
    data: new TextEncoder().encode(name),
  });

  const a = s.save(null, {
    ...input,
    attachments: [file('a.txt'), file('b.txt')],
  });

  const [first, second] = a.attachments!;
  const dir = s.filesDir(a.id);
  assert.equal(readdirSync(dir).length, 2);

  // Absent keeps them; by id keeps that one; the other is removed from disk.
  assert.equal(s.save(a.id, input).attachments?.length, 2);
  const kept = s.save(a.id, {...input, attachments: [{id: first!.id}]});
  assert.deepEqual(kept.attachments, [first]);
  assert.deepEqual(readdirSync(dir), [first!.id]);
  assert.ok(second);

  s.delete(a.id);
  assert.equal(existsSync(dir), false);
});

test("an unreadable file isn't overwritten by the scheduler", () => {
  const {make, dataDir} = setup();
  writeFileSync(join(dataDir, 'automations.json'), '{not json');
  const s = make();
  assert.deepEqual(s.view(), {automations: [], runs: []});
  assert.equal(s.store.write({automations: [], runs: []}), false);
  // Saving by the user does replace it.
  s.save(null, input);
  assert.equal(s.view().automations.length, 1);
});
