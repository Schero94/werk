import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';

import {testEnv} from './host-env.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'rokura-evict-'));

const env = testEnv(dir);

const message = (text: string, seq: number) =>
  ({type: 'assistant.delta', sessionId: 's', seq, text}) as CoreEvent;

test('only the most recently used threads stay loaded, and dropped ones reload as they were', async () => {
  const {WorkspaceStore} = await import('../src/stores/workspace-store.ts');

  const {SettingsStore} = await import('../src/stores/settings-store.ts');
  const {ThreadRegistry, KEEP_LOADED} =
    await import('../src/threads/thread-registry.ts');

  const store = new WorkspaceStore(null, dir);
  const project = store.createProject({
    name: 'p',
    sources: [{kind: 'folder', path: dir}],
  });

  const ids = Array.from({length: KEEP_LOADED + 2}, (_, i) => {
    const t = store.createThread(project.id, `t${i}`);
    store.saveThread(t.id, {history: [], events: [message(`hello ${i}`, 0)]});

    return t.id;
  });

  const loads: string[] = [];
  const loadThreadEvents = store.loadThreadEvents.bind(store);

  store.loadThreadEvents = (id: string) => {
    loads.push(id);

    return loadThreadEvents(id);
  };

  const registry = new ThreadRegistry({
    settings: new SettingsStore(env),
    store,
    runtime: () => {
      throw new Error('unused');
    },
    extraTools: async () => ({tools: []}) as never,
    onEvent: () => {},
    onTurnFinished: () => {},
    onStatusChanged: () => {},
    onThreadChanged: () => {},
    onTurnWithdrawn: () => {},
  });

  for (const id of ids) registry.events(id);
  assert.equal(loads.length, ids.length);

  // The latest thread is still loaded; the first was dropped and comes back from disk with its events.
  registry.events(ids.at(-1)!);
  assert.equal(loads.length, ids.length);
  assert.deepEqual(registry.events(ids[0]!), [message('hello 0', 0)]);
  assert.equal(loads.length, ids.length + 1);
});
