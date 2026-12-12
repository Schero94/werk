import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import {WorkspaceStore} from '../src/stores/workspace-store.ts';
import {
  migrateWorkspace,
  threadFromDisk,
  threadToDisk,
  WORKSPACE_VERSION,
} from '../src/stores/workspace/migrations.ts';

const fresh = () => {
  const dataDir = mkdtempSync(path.join(tmpdir(), 'rokura-ws-'));
  const folder = path.join(dataDir, 'repo');
  mkdirSync(folder);

  return {dataDir, folder};
};

const onDisk = (dataDir: string) =>
  JSON.parse(readFileSync(path.join(dataDir, 'workspace.json'), 'utf8')) as {
    version: number;
    threads: Record<string, unknown>[];
    projects: Record<string, unknown>[];
  };

test('threads are read with where they work filled in, and written without Local and this computer', () => {
  const local = threadFromDisk({
    id: 'a',
    projectId: 'p',
    title: 'a',
    createdAt: 1,
    updatedAt: 1,
  });

  assert.equal(local.worktreeId, null);
  assert.equal(local.placement, 'local');
  assert.ok(!('worktreeId' in threadToDisk(local)));
  assert.ok(!('placement' in threadToDisk(local)));

  const cloud = threadFromDisk({
    id: 'b',
    projectId: 'p',
    title: 'b',
    createdAt: 1,
    updatedAt: 1,
    worktreeId: 'w',
    placement: 'cloud',
  });

  assert.deepEqual(
    {worktreeId: cloud.worktreeId, placement: cloud.placement},
    {worktreeId: 'w', placement: 'cloud'},
  );

  assert.equal(threadToDisk(cloud).placement, 'cloud');
  assert.equal(threadToDisk(cloud).worktreeId, 'w');
});

test('an old workspace file is migrated: folders become sources, threads lose their branch', () => {
  const migrated = migrateWorkspace({
    version: 1,
    projects: [
      {
        id: 'p',
        name: 'p',
        createdAt: 1,
        folders: [{name: 'repo', path: '/tmp/repo'}],
      } as never,
    ],
    threads: [
      {
        id: 't',
        projectId: 'p',
        title: 't',
        createdAt: 1,
        updatedAt: 1,
        branch: 'x',
      } as never,
    ],
    activeProjectId: 'p',
    activeThreadId: null,
  });

  assert.equal(migrated.version, WORKSPACE_VERSION);
  assert.ok(!('folders' in migrated.projects[0]!));
  assert.equal(migrated.projects[0]!.sources.length, 1);
  assert.ok(!('branch' in migrated.threads[0]!));
});

test('the store creates, reloads and deletes threads with normalized places', async () => {
  const {dataDir, folder} = fresh();
  const store = await WorkspaceStore.open(folder, dataDir);
  const projectId = store.projects[0]!.id;
  const local = store.createThread(projectId, 'local');
  const cloud = store.createThread(
    projectId,
    'cloud',
    undefined,
    undefined,
    'cloud',
  );

  assert.equal(local.worktreeId, null);
  assert.equal(local.placement, 'local');
  assert.equal(store.placement(cloud.id), 'cloud');

  await store.flush();
  const disk = onDisk(dataDir);
  assert.ok(!('placement' in disk.threads[0]!));
  assert.equal(disk.threads[1]!.placement, 'cloud');

  const again = await WorkspaceStore.open(null, dataDir);
  assert.equal(again.thread(local.id)!.placement, 'local');
  assert.equal(again.thread(cloud.id)!.placement, 'cloud');

  store.setActive(projectId, cloud.id);
  store.deleteThread(cloud.id);
  assert.equal(store.activeThreadId, null);
  assert.equal(store.thread(cloud.id), undefined);
});

test('removing a worktree moves its threads to Local and lets go of a blank thread there', async () => {
  const {dataDir, folder} = fresh();
  const store = await WorkspaceStore.open(folder, dataDir);
  const projectId = store.projects[0]!.id;
  store.addWorktree(projectId, {id: 'w', repos: []} as never);
  const t = store.createThread(projectId, 'in w', undefined, 'w');
  store.setActive(projectId, null, 'w');
  assert.equal(store.draftWorktreeId, 'w');

  store.removeWorktree(projectId, 'w');
  assert.equal(store.thread(t.id)!.worktreeId, null);
  assert.equal(store.draftWorktreeId, null);
});

test('a save from another copy of the app is picked up, keeping what this copy has open', async () => {
  const {dataDir, folder} = fresh();
  const mine = await WorkspaceStore.open(folder, dataDir);
  const projectId = mine.projects[0]!.id;
  const open = mine.createThread(projectId, 'open here');
  mine.setActive(projectId, open.id);
  await mine.flush();

  const other = await WorkspaceStore.open(null, dataDir);
  other.setActive(projectId, null);
  const made = other.createThread(projectId, 'made there');
  await other.flush();

  // File versions are by mtime; make sure this copy sees a change.
  const file = path.join(dataDir, 'workspace.json');
  writeFileSync(file, readFileSync(file));
  await mine.refresh();
  assert.ok(mine.thread(made.id));
  assert.equal(mine.activeThreadId, open.id);
});

test('migrating v4 -> v5 appends Prepare PR and gates Proof on legacy 3-stage preset boards only', () => {
  const migrated = migrateWorkspace({
    version: 4,
    projects: [
      {
        id: 'p-preset',
        name: 'Preset',
        sources: [],
        createdAt: 1,
        board: {
          stages: [
            {id: 'prepare', name: 'Prepare', prompt: 'prep', gate: 'auto'},
            {id: 'build', name: 'Build', prompt: 'build', gate: 'auto'},
            {
              id: 'proof',
              name: 'Proof',
              prompt: 'custom proof prompt',
              gate: 'auto',
            },
          ],
        },
      },
      {
        id: 'p-custom',
        name: 'Custom',
        sources: [],
        createdAt: 1,
        board: {
          stages: [
            {id: 'triage', name: 'Triage', prompt: 'triage', gate: 'auto'},
          ],
        },
      },
    ],
    threads: [],
    activeProjectId: 'p-preset',
    activeThreadId: null,
  });

  assert.equal(migrated.version, WORKSPACE_VERSION);
  const presetBoard = migrated.projects[0]!.board!;
  assert.deepEqual(
    presetBoard.stages.map(s => s.id),
    ['prepare', 'build', 'proof', 'prepare-pr'],
  );

  assert.equal(presetBoard.stages[2]!.gate, 'you');
  assert.equal(presetBoard.stages[2]!.prompt, 'custom proof prompt');
  assert.equal(presetBoard.stages[3]!.name, 'Prepare PR');
  assert.equal(presetBoard.stages[3]!.gate, 'auto');

  const customBoard = migrated.projects[1]!.board!;
  assert.deepEqual(
    customBoard.stages.map(s => s.id),
    ['triage'],
  );
});
