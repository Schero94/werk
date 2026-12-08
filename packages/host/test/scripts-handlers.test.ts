import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import type {Place} from '@n8n-loop/protocol/host-api/inputs';

import type {AppContext} from '../src/app-context.ts';
import {HostEvents} from '../src/events.ts';
import {scriptsHandlers} from '../src/handlers/scripts-handlers.ts';
import {ScriptRunner} from '../src/scripts/script-runner.ts';
import {WorkspaceStore} from '../src/stores/workspace-store.ts';

async function waitFor(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();

  while (!check()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error('Timed out waiting for condition.');
    }

    await new Promise(resolve => setTimeout(resolve, 25));
  }
}

test('scriptsHandlers creates, updates, runs, stops, and deletes scripts and hooks', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'loop-scripts-test-'));
  const workDir = mkdtempSync(join(tmpdir(), 'loop-scripts-cwd-'));
  const store = await WorkspaceStore.open(null, dir);
  const events = new HostEvents();
  const changed: string[] = [];
  events.subscribe((name, payload) => {
    if (name === 'scriptsChanged') {
      changed.push((payload as {projectId: string}).projectId);
    }
  });

  const project = store.createProject({
    name: 'Test Project',
    sources: [{kind: 'folder', path: workDir}],
  });

  const place: Place = {
    projectId: project.id,
    worktreeId: null,
    placement: 'local',
  };

  const runner = new ScriptRunner(store, projectId =>
    events.push('scriptsChanged', {projectId}),
  );

  const ctx = {store, scripts: runner, events} as unknown as AppContext;
  const handlers = scriptsHandlers(ctx);

  try {
    const script = await handlers.createScript(project.id, {
      name: 'Greet',
      command: 'echo hello-scripts',
    });

    assert.equal(script.name, 'Greet');

    await handlers.updateScript(project.id, {
      id: script.id,
      command: 'echo updated-hello',
    });

    await handlers.runScript(place, {id: script.id, kind: 'script'});
    await waitFor(
      () => runner.runsForPlace(place)[script.id]?.status === 'succeeded',
    );

    const view = await handlers.listScripts(place);
    assert.equal(view.scripts.length, 1);
    assert.equal(view.runs[script.id]?.status, 'succeeded');
    assert.ok(view.runs[script.id]?.output.includes('updated-hello'));

    // Long-running script can be stopped.
    const longScript = await handlers.createScript(project.id, {
      name: 'Sleeper',
      command: 'sleep 30',
    });

    await handlers.runScript(place, {id: longScript.id, kind: 'script'});
    assert.equal(runner.runsForPlace(place)[longScript.id]?.status, 'running');
    const stopped = await handlers.stopScript(place, {
      id: longScript.id,
      kind: 'script',
    });

    assert.equal(stopped, true);
    assert.equal(runner.runsForPlace(place)[longScript.id]?.status, 'stopped');

    // Hook CRUD + lifecycle trigger execution.
    const hook = await handlers.createHook(project.id, {
      trigger: 'worktree:archive',
      command: 'echo archive-hook-ran',
      enabled: true,
    });

    const disabledHook = await handlers.createHook(project.id, {
      trigger: 'worktree:archive',
      command: 'echo should-not-run',
      enabled: false,
    });

    await runner.runHooksForTrigger(place, 'worktree:archive');
    const afterHooks = runner.runsForPlace(place);
    assert.equal(afterHooks[hook.id]?.status, 'succeeded');
    assert.ok(afterHooks[hook.id]?.output.includes('archive-hook-ran'));
    assert.equal(afterHooks[disabledHook.id], undefined);

    await handlers.updateHook(project.id, {id: disabledHook.id, enabled: true});
    await handlers.deleteHook(project.id, hook.id);
    await handlers.deleteScript(project.id, script.id);
    await handlers.deleteScript(project.id, longScript.id);

    const finalView = await handlers.listScripts(place);
    assert.equal(finalView.scripts.length, 0);
    assert.equal(finalView.hooks.length, 1);
    assert.equal(finalView.hooks[0]?.enabled, true);
    assert.ok(changed.includes(project.id));

    // Unbounded single-line output without newlines is capped.
    const hugeScript = await handlers.createScript(project.id, {
      name: 'HugeLine',
      command: `node -e "process.stdout.write('x'.repeat(2_000_000))"`,
    });

    await handlers.runScript(place, {id: hugeScript.id, kind: 'script'});
    await waitFor(
      () => runner.runsForPlace(place)[hugeScript.id]?.status === 'succeeded',
    );

    const hugeOutput = runner.runsForPlace(place)[hugeScript.id]?.output ?? [];
    const totalChars = hugeOutput.reduce((sum, l) => sum + l.length, 0);
    assert.ok(
      totalChars < 10_000,
      `Expected capped output, got ${totalChars} chars`,
    );
    assert.ok(
      hugeOutput.some(l => l.endsWith('… [truncated]')),
      'Expected truncated suffix on oversized line',
    );

    // Deleting/stopping a project stops running scripts and clears their run state.
    const orphanScript = await handlers.createScript(project.id, {
      name: 'Orphan',
      command: 'sleep 30',
    });

    await handlers.runScript(place, {id: orphanScript.id, kind: 'script'});
    assert.equal(
      runner.runsForPlace(place)[orphanScript.id]?.status,
      'running',
    );

    runner.stopProject(project.id);
    assert.deepEqual(runner.runsForPlace(place), {});
  } finally {
    runner.shutdown();
    await store.flush();
    rmSync(dir, {recursive: true, force: true});
    rmSync(workDir, {recursive: true, force: true});
  }
});
