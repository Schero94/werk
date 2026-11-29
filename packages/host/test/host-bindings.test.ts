import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, realpathSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {
  BINDINGS,
  BindingBackend,
  type HostBinding,
  mergeProjectRecord,
} from '../src/data/host-bindings.ts';
import {MemoryBackend} from '../src/data/memory-backend.ts';
import {memoryStorage} from '../src/data/memory-storage.ts';
import {NotThreadOwner} from '../src/data/record.ts';
import {refreshRepoIdentities} from '../src/git/repo-identity.ts';
import {hostId} from '../src/host-id.ts';
import {connectInMemory, createHost, type Host} from '../src/index.ts';
import {testEnv} from './host-env.ts';

/** A checkout of `remote` in a fresh folder. */
function clone(remote: string): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'rokura-clone-')));
  execFileSync('git', ['init', '-q'], {cwd: dir});
  execFileSync('git', ['remote', 'add', 'origin', remote], {cwd: dir});

  return dir;
}

/** A host on its own data folder (so its own host id) whose workspace is the shared account records. */
async function computer(rows: MemoryBackend): Promise<Host> {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'rokura-host-')));
  mkdirSync(dataDir, {recursive: true});

  return createHost({
    env: testEnv(dataDir),
    loadCatalog: false,
    storage: {
      ...memoryStorage(),
      workspace: new BindingBackend(rows, hostId(dataDir)),
    },
  });
}

// A project is its repository: a second computer adding its own checkout joins the project, it doesn't make another.
test('a checkout of a repository the account already has joins its project on this host', async () => {
  const rows = new MemoryBackend();
  const laptop = await computer(rows);
  const mine = clone('git@github.com:acme/api.git');
  const onLaptop = connectInMemory(
    laptop.dispatcher(() => ({}) as never),
    laptop.events,
  );

  await onLaptop.invoke('createProject', {
    name: 'api',
    sources: [{kind: 'folder', path: mine}],
  });

  const project = laptop.context.store.projects[0]!;
  await refreshRepoIdentities(laptop.context.store, project.id);
  onLaptop.close();
  await laptop.dispose(1000);

  const desktop = await computer(rows);
  const theirs = desktop.context.store.projects;
  assert.equal(theirs.length, 1);
  const folder = theirs[0]!.sources[0]!;
  assert.equal(
    folder.kind === 'folder' && folder.path,
    '',
    'this computer has no folder for it yet',
  );

  const other = clone('https://github.com/acme/api');
  const onDesktop = connectInMemory(
    desktop.dispatcher(() => ({}) as never),
    desktop.events,
  );

  await onDesktop.invoke('createProject', {
    name: 'api copy',
    sources: [{kind: 'folder', path: other}],
  });

  assert.equal(desktop.context.store.projects.length, 1, 'no second project');
  assert.equal(desktop.context.store.activeProjectId, project.id);
  const bound = desktop.context.store.projects[0]!.sources[0]!;
  assert.equal(bound.kind === 'folder' && bound.path, other);

  // Each computer keeps its own folder for the project, and its own selection.
  const bindings = (await rows.load(BINDINGS)) as HostBinding[];
  assert.deepEqual(
    bindings.map(b => Object.values(b.sources)[0]).sort(),
    [mine, other].sort(),
  );

  assert.equal((await rows.load('selection')).length, 2);

  // A folder of another repository still makes its own project.
  const unrelated = clone('git@github.com:acme/web.git');
  await onDesktop.invoke('createProject', {
    name: 'web',
    sources: [{kind: 'folder', path: unrelated}],
  });

  assert.equal(desktop.context.store.projects.length, 2);

  onDesktop.close();
  await desktop.dispose(1000);
});

// One store, one writer per thread: the host that made a thread runs it, and another computer can't write its turns.
test('only the host that owns a thread writes its conversation', async () => {
  const rows = new MemoryBackend();
  const laptop = await computer(rows);
  const project = laptop.context.store.createProject({
    name: 'notes',
    sources: [
      {
        kind: 'folder',
        path: realpathSync(mkdtempSync(join(tmpdir(), 'rokura-notes-'))),
      },
    ],
  });

  const thread = laptop.context.store.createThread(project.id, 'Plan', 'm');
  assert.equal(thread.owner?.hostId, laptop.context.store.file.hostId);
  const entry = {kind: 'step', events: []} as never;
  await laptop.context.store.appendJournal(thread.id, entry);
  await laptop.dispose(1000);

  const desktop = await computer(rows);
  const store = desktop.context.store;
  assert.ok(store.thread(thread.id), 'the desktop sees the thread');
  await assert.rejects(
    () => store.appendJournal(thread.id, entry),
    NotThreadOwner,
  );

  await assert.rejects(
    () => store.saveThread(thread.id, {history: [], events: []}),
    NotThreadOwner,
  );

  // Its own forks are its own.
  const fork = await store.forkThread(thread.id, 0, () => ({
    history: [],
    events: [],
  }));

  assert.equal(fork.owner?.hostId, store.file.hostId);
  await store.appendJournal(fork.id, entry);
  await desktop.dispose(1000);
});

test('mergeProjectRecord copies incoming local paths and worktree paths onto unbound slots while keeping existing paths', () => {
  const existing: {
    id: string;
    sources: {
      id: string;
      kind: 'folder';
      name: string;
      path: string;
      repo?: {remote: string};
    }[];
    worktrees: {id: string; repos: {repoRoot: string; path: string}[]}[];
  } = {
    id: 'p1',
    sources: [
      {id: 's1', kind: 'folder', name: 'app', path: ''},
      {id: 's2', kind: 'folder', name: 'docs', path: '/mac-a/docs'},
    ],
    worktrees: [
      {
        id: 'w1',
        repos: [{repoRoot: '', path: ''}],
      },
    ],
  };

  const incoming = {
    id: 'p1',
    sources: [
      {
        id: 's1',
        kind: 'folder' as const,
        name: 'app',
        path: '/mac-b/app',
        repo: {remote: 'https://github.com/acme/app'},
      },
      {id: 's2', kind: 'folder' as const, name: 'docs', path: '/mac-b/docs'},
    ],
    worktrees: [
      {
        id: 'w1',
        repos: [{repoRoot: '/mac-b/app', path: '/mac-b/wt/feat'}],
      },
    ],
  };

  const merged = mergeProjectRecord(incoming, existing);
  assert.ok(merged);
  assert.equal(merged.sources[0]?.path, '/mac-b/app');
  assert.equal(merged.sources[0]?.repo?.remote, 'https://github.com/acme/app');
  assert.equal(merged.sources[1]?.path, '/mac-a/docs');
  assert.equal(merged.worktrees?.[0]?.repos[0]?.repoRoot, '/mac-b/app');
  assert.equal(merged.worktrees?.[0]?.repos[0]?.path, '/mac-b/wt/feat');
});
