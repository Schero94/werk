import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {mock, test} from 'node:test';

import type {CoreEvent} from '@rokura/protocol';

const dir = mkdtempSync(path.join(tmpdir(), 'rokura-evict-'));

mock.module('electron', {
  namedExports: {
    app: {getPath: () => dir},
    safeStorage: {
      isEncryptionAvailable: () => true,
      encryptString: (s: string) => Buffer.from(`enc:${s}`),
      decryptString: (b: Buffer) => b.toString().replace(/^enc:/, ''),
    },
  },
});

const message = (text: string, seq: number) =>
  ({type: 'assistant.delta', sessionId: 's', seq, text}) as CoreEvent;

test('only the most recently used threads stay loaded, and dropped ones reload as they were', async () => {
  const {WorkspaceStore} =
    await import('../src/main/stores/workspace-store.ts');

  const {SettingsStore} = await import('../src/main/stores/settings-store.ts');
  const {ThreadRegistry, KEEP_LOADED} =
    await import('../src/main/thread-registry.ts');

  const store = new WorkspaceStore(null);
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
  const loadThread = store.loadThread.bind(store);

  store.loadThread = (id: string) => {
    loads.push(id);

    return loadThread(id);
  };

  const registry = new ThreadRegistry({
    settings: new SettingsStore(),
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
