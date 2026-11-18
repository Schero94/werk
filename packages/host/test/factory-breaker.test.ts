import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mock, test} from 'node:test';

import {listProviders} from '@n8n-loop/core';

import {
  type Attack,
  breakerOf,
  MAX_BREAKS,
  restoreTree,
  snapshotTree,
} from '../src/factory-breaker.ts';
import {factoryOf} from '../src/factory.ts';
import {connectInMemory, createHost} from '../src/index.ts';
import {testEnv} from './host-env.ts';

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {encoding: 'utf8'}).trim();

function repoWith(files: Record<string, string>): string {
  const repo = mkdtempSync(join(tmpdir(), 'rokura-break-'));
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'user.name', 't');

  for (const [f, text] of Object.entries(files)) {
    mkdirSync(join(repo, f, '..'), {recursive: true});
    writeFileSync(join(repo, f), text);
  }

  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');

  return repo;
}

test('what the breaker changes outside its folder is put back, and its own folder is kept', async () => {
  const repo = repoWith({'app.ts': 'a\n', 'keep.ts': 'k\n'});
  const own = '.factory/work/x/breaks';

  // The agent's own work: an uncommitted change and an untracked file.
  writeFileSync(join(repo, 'app.ts'), 'agent\n');
  writeFileSync(join(repo, 'new.ts'), 'agent new\n');
  const head = git(repo, 'rev-parse', 'HEAD');
  const before = await snapshotTree(repo, own);

  // The breaker: edits tracked and untracked files, adds one, commits, deletes one, and writes in its own folder.
  writeFileSync(join(repo, 'app.ts'), 'broken\n');
  writeFileSync(join(repo, 'new.ts'), 'broken new\n');
  writeFileSync(join(repo, 'stray.ts'), 'stray\n');
  git(repo, 'commit', '-q', '-am', 'oops');
  execFileSync('rm', [join(repo, 'keep.ts')]);
  mkdirSync(join(repo, own), {recursive: true});
  writeFileSync(join(repo, own, 'probe.sh'), 'echo\n');

  const restored = await restoreTree(repo, own, before);

  assert.deepEqual(restored, ['app.ts', 'keep.ts', 'new.ts', 'stray.ts']);
  assert.equal(git(repo, 'rev-parse', 'HEAD'), head);
  assert.equal(readFileSync(join(repo, 'app.ts'), 'utf8'), 'agent\n');
  assert.equal(readFileSync(join(repo, 'new.ts'), 'utf8'), 'agent new\n');
  assert.equal(readFileSync(join(repo, 'keep.ts'), 'utf8'), 'k\n');
  assert.equal(existsSync(join(repo, 'stray.ts')), false);
  assert.equal(existsSync(join(repo, own, 'probe.sh')), true);
});

test('a breaker that changed nothing outside its folder restores nothing', async () => {
  const repo = repoWith({'app.ts': 'a\n'});
  const own = 'breaks';
  const before = await snapshotTree(repo, own);
  mkdirSync(join(repo, own));
  writeFileSync(join(repo, own, 'log.txt'), 'x\n');

  assert.deepEqual(await restoreTree(repo, own, before), []);
});

async function onProve(settings: Record<string, unknown> = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), 'rokura-factory-'));
  const repo = join(dataDir, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'user.name', 't');
  writeFileSync(join(repo, 'app.ts'), 'export const a = 1;\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');

  const host = createHost({env: testEnv(dataDir), loadCatalog: false});
  const client = connectInMemory(
    host.dispatcher(() => ({}) as never),
    host.events,
    {remote: true},
  );

  const {settings: models, catalog} = host.context;
  const credentialId = models.addCredential(
    {
      name: 'Key',
      providerId: 'anthropic',
      adapter: 'anthropic',
      baseURL: 'https://provider.test/v1',
      apiKey: 'k',
    },
    listProviders(catalog),
  );

  models.addModels(
    [
      {
        kind: 'catalog',
        providerId: 'anthropic',
        modelId: 'claude-sonnet-5-5',
        credentialId,
      },
    ],
    catalog,
  );

  mock.method(host.context, 'startTurn', () => {});
  await client.invoke('createProject', {
    name: 'demo',
    sources: [{kind: 'folder', path: repo}],
  });

  const {projects} = await client.invoke('getWorkspace');
  const projectId = projects.find(p => p.name === 'demo')!.id;

  await client.invoke('saveFactory', projectId, {
    enabled: true,
    merge: 'ask',
    modelId: null,
    ...settings,
  });

  const work = await client.invoke('startFactoryWork', {
    projectId,
    goal: 'Saving an empty title keeps the old one',
  });

  const factory = factoryOf(host.context);
  // Prove's own checks and its questioner are tested elsewhere: here they pass, so only the breaker decides.
  const f = factory as unknown as Record<string, (...a: never[]) => unknown>;
  mock.method(f, 'check', async () => null);
  mock.method(f, 'question', async () => ({held: null, note: null}));
  (f.update as (id: string, fn: (x: {step: string}) => void) => void).call(
    factory,
    work.id,
    x => {
      x.step = 'prove';
    },
  );

  // What the breaker comes back with next; an Error makes it fail.
  const attacks: number[] = [];
  let next: Partial<Attack> | Error = {};
  mock.method(breakerOf(host.context), 'attack', async (...args: unknown[]) => {
    attacks.push(args[1] as number);
    if (next instanceof Error) throw next;

    return {breaks: [], survived: [], report: 'r.md', restored: [], ...next};
  });

  const answer = (a: Partial<Attack> | Error) => {
    next = a;
  };

  const prove = () =>
    factory.finishStep(work.threadId!, {
      step: 'prove',
      summary: 'Green',
      checks: [],
    });

  const shown = async () =>
    (await client.invoke('listFactory')).work.find(w => w.id === work.id)!;

  const back = () =>
    (
      f.update as (
        id: string,
        fn: (x: {step: string; next: boolean}) => void,
      ) => void
    ).call(factory, work.id, x => {
      x.step = 'prove';
      x.next = false;
    });

  const close = async () => {
    mock.restoreAll();
    factory.stopWatching();
    client.close();
    await host.dispose(100);
  };

  return {prove, answer, shown, back, attacks, close};
}

const BREAK = {
  title: 'Empty title wipes it',
  repro: 'node probe.mjs ""',
  expected: 'old title kept',
  actual: 'title is ""',
  evidence: 'breaks/round-1/empty.log',
};

test('a break sends proven work back to Build with the repro; a hold lets it go on to Review', async () => {
  const s = await onProve();

  try {
    s.answer({breaks: [BREAK]});
    const sent = await s.prove();
    assert.equal(sent.ok, true);
    assert.match(sent.message, /broke the work in round 1/);
    assert.match(sent.message, /node probe\.mjs ""/);
    assert.match(sent.message, /back to Build/);

    let w = await s.shown();
    assert.equal(w.step, 'build');
    assert.match(w.refused ?? '', /Empty title wipes it/);
    assert.equal(w.breakerRuns?.length, 1);
    assert.equal(w.breakerRuns?.[0]?.outcome, 'broke');
    assert.equal(
      w.history.some(h => h.step === 'prove'),
      false,
    );

    s.back();
    s.answer({survived: ['50 concurrent saves held']});
    const again = await s.prove();
    assert.equal(again.ok, true);
    assert.match(again.message, /couldn't break it/);
    w = await s.shown();
    assert.equal(w.step, 'review');
    assert.equal(w.breakerRuns?.at(-1)?.outcome, 'held');
    assert.deepEqual(s.attacks, [1, 2]);
  } finally {
    await s.close();
  }
});

test('after MAX_BREAKS breaks the work stops for the user instead of going round again', async () => {
  const s = await onProve();

  try {
    s.answer({breaks: [BREAK]});

    for (let i = 1; i < MAX_BREAKS; i++) {
      await s.prove();
      assert.equal((await s.shown()).step, 'build');
      s.back();
    }

    const last = await s.prove();
    assert.match(last.message, /the limit/);
    const w = await s.shown();
    assert.equal(w.state, 'needs-you');
    assert.equal(w.step, 'prove');
    assert.match(w.ask ?? '', /broke it 3 times/);
  } finally {
    await s.close();
  }
});

test('a breaker that fails, or is turned off, never stops the work', async () => {
  const s = await onProve();

  try {
    s.answer(new Error('model unreachable'));
    const r = await s.prove();
    assert.equal(r.ok, true);
    assert.match(r.message, /couldn't attack the work.*model unreachable/);
    const w = await s.shown();
    assert.equal(w.step, 'review');
    assert.equal(w.breakerRuns?.[0]?.outcome, 'failed');
  } finally {
    await s.close();
  }

  const off = await onProve({breaker: false});

  try {
    off.answer({breaks: [BREAK]});
    assert.equal((await off.prove()).ok, true);
    const w = await off.shown();
    assert.equal(w.step, 'review');
    assert.equal(w.breakerRuns, undefined);
    assert.deepEqual(off.attacks, []);
  } finally {
    await off.close();
  }
});
