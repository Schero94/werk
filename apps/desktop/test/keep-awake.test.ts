import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {beforeEach, mock, test} from 'node:test';

import type {KeepAwakeState} from '@n8n-loop/protocol/host-api/ipc';

/** The blockers held now, and every one ever started, as Electron's `powerSaveBlocker` would hand them out. */
const held = new Set<number>();
const started: string[] = [];

mock.module('electron', {
  exports: {
    powerSaveBlocker: {
      start: (type: string) => {
        started.push(type);
        held.add(started.length);

        return started.length;
      },
      stop: (id: number) => held.delete(id),
    },
  },
});

// Loaded after the mock, so KeepAwake gets the fake blocker.
const load = () => import('../src/main/keep-awake.ts');

beforeEach(() => {
  held.clear();
  started.length = 0;
});

async function keepAwake(saved?: string) {
  const file = join(mkdtempSync(join(tmpdir(), 'loop-keep-awake-')), 'k.json');
  if (saved !== undefined) writeFileSync(file, saved);
  const told: KeepAwakeState[] = [];
  const {KeepAwake} = await load();

  return {file, told, awake: new KeepAwake(file, s => told.push(s))};
}

test('off by default: agents working never keep the computer awake', async () => {
  const {awake, told} = await keepAwake();

  awake.setWorking(true);
  assert.deepEqual(awake.state, {mode: 'off', active: false});
  assert.equal(held.size, 0);
  assert.deepEqual(told, []);
});

test('while agents work: held from the first agent working to the last one stopping, the window told of each change', async () => {
  const {awake, told} = await keepAwake();

  assert.deepEqual(awake.setMode('agents'), {mode: 'agents', active: false});
  awake.setWorking(true);
  awake.setWorking(true);
  assert.deepEqual(started, ['prevent-app-suspension']);
  assert.equal(held.size, 1);

  awake.setWorking(false);
  assert.equal(held.size, 0);
  assert.deepEqual(told, [
    {mode: 'agents', active: false},
    {mode: 'agents', active: true},
    {mode: 'agents', active: false},
  ]);
});

test('turning it off while agents work lets the computer sleep at once', async () => {
  const {awake} = await keepAwake();

  awake.setMode('agents');
  awake.setWorking(true);
  awake.setMode('off');
  assert.equal(held.size, 0);
  assert.deepEqual(awake.state, {mode: 'off', active: false});
});

test('always: held whatever agents do, with one blocker', async () => {
  const {awake} = await keepAwake();

  awake.setMode('always');
  awake.setWorking(true);
  awake.setWorking(false);
  assert.deepEqual(awake.state, {mode: 'always', active: true});
  assert.equal(started.length, 1);
  assert.equal(held.size, 1);
});

test('the choice is saved for the next launch, which holds at once for always', async () => {
  const {awake, file} = await keepAwake();
  awake.setMode('always');
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {mode: 'always'});

  held.clear();
  const {KeepAwake} = await load();
  const next = new KeepAwake(file, () => {});
  assert.deepEqual(next.state, {mode: 'always', active: true});
  assert.equal(held.size, 1);
});

test('a broken or unknown saved choice reads as off', async () => {
  for (const saved of ['not json', 'null', '{"mode":"sometimes"}']) {
    const {awake} = await keepAwake(saved);
    assert.equal(awake.state.mode, 'off');
  }
});
