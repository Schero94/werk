import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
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
import type {FactoryWork} from '@n8n-loop/protocol/host-api/factory';
import {
  rankAsk,
  type Responsibility,
} from '@n8n-loop/protocol/host-api/factory-responsibility';

import {earn, lowerBound, type EarnWork} from '../src/factory-earned.ts';
import {questionersOf} from '../src/factory-questions.ts';
import {
  responsibilitiesOf,
  safeCommand,
} from '../src/factory-responsibilities.ts';
import {computeStats, modelFamily} from '../src/factory-stats.ts';
import {factoryOf, type StoredWork} from '../src/factory.ts';
import {connectInMemory, createHost} from '../src/index.ts';
import {testEnv} from './host-env.ts';

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {encoding: 'utf8'}).trim();

async function setUp() {
  const dataDir = mkdtempSync(join(tmpdir(), 'rokura-resp-'));
  const repo = join(dataDir, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'user.email', 't@t');
  git(repo, 'config', 'user.name', 't');
  writeFileSync(join(repo, 'app.mjs'), 'export const a = 1;\n');
  writeFileSync(
    join(repo, 'package.json'),
    `${JSON.stringify({name: 'demo', scripts: {check: 'node app.mjs'}})}\n`,
  );

  git(repo, 'add', '.');
  git(repo, 'commit', '-q', '-m', 'init');

  const host = createHost({env: testEnv(dataDir), loadCatalog: false});
  const client = connectInMemory(
    host.dispatcher(() => ({}) as never),
    host.events,
    {remote: true},
  );

  const {settings, catalog} = host.context;
  const credentialId = settings.addCredential(
    {
      name: 'Key',
      providerId: 'anthropic',
      adapter: 'anthropic',
      baseURL: 'https://provider.test/v1',
      apiKey: 'k',
    },
    listProviders(catalog),
  );

  settings.addModels(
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

  mock.method(host.context, 'startTurn', () => undefined);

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
  });

  // No model in tests: learning finds nothing unless a test stands in for the model.
  mock.method(responsibilitiesOf(host.context), 'suggest', async () => null);

  const close = async () => {
    factoryOf(host.context).stopWatching();
    client.close();
    await host.dispose(100);
  };

  return {host, client, repo, projectId, close};
}

type Setup = Awaited<ReturnType<typeof setUp>>;

interface FactoryInternals {
  update(id: string, f: (w: StoredWork) => void): void;
  stored(): StoredWork[];
  read(): {work: StoredWork[]};
  write(data: unknown): void;
}

const internals = (s: Setup) =>
  factoryOf(s.host.context) as unknown as FactoryInternals;

const LOADS = {
  name: 'loads',
  command: 'node --input-type=module -e "import(\'./app.mjs\')"',
  timeoutSec: 30,
};

/** A responsibility as learning leaves it, put straight into the host's file; tests answer it as the user would. */
function learned(s: Setup, over: Partial<Responsibility> = {}): string {
  const file = join(s.host.context.env.dataDir, 'responsibilities.json');
  const id = randomUUID();

  const prev = existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as {responsibilities: unknown[]})
        .responsibilities
    : [];

  const r: Partial<Responsibility> & {id: string} = {
    id,
    projectId: s.projectId,
    slug: `app-loads-${prev.length}`,
    createdAt: Date.now(),
    name: 'App loads',
    goal: 'Importing app.mjs does not throw.',
    probes: [LOADS],
    status: 'proposed',
    learnedFrom: [
      {
        at: 1,
        workId: 'w0',
        title: 'Broke the app',
        mistake: 'It threw on load.',
        kind: 'regression',
      },
    ],
    replay: {
      at: 1,
      bad: 'b',
      good: 'g',
      failedOnBad: true,
      passedOnGood: true,
    },
    merge: 'ask',
    ...over,
  };

  writeFileSync(file, JSON.stringify({responsibilities: [...prev, r]}));

  return id;
}

async function kept(
  s: Setup,
  over: Partial<Responsibility> = {},
): Promise<string> {
  const id = learned(s, over);
  await responsibilitiesOf(s.host.context).answer(id, 'keep');

  return id;
}

const start = (s: Setup, responsibilityId: string | null, goal = 'A change') =>
  factoryOf(s.host.context).start(
    {projectId: s.projectId, goal},
    {threadId: null, automationId: null, workId: null, responsibilityId},
  );

let clock = 0;

/**
 * `n` merges on the responsibility's record, cloned from a piece of work already started: what its limits are
 * learned from. Each lands after the one before.
 */
function merged(
  s: Setup,
  responsibilityId: string,
  n: number,
  over: Partial<StoredWork> = {},
): string[] {
  const f = internals(s);
  const data = f.read();
  const template = data.work[0]!;
  const ids: string[] = [];

  for (let i = 0; i < n; i++) {
    clock = Math.max(clock, Date.now()) + 1;
    const id = randomUUID();
    ids.push(id);

    data.work.push({
      ...structuredClone(template),
      id,
      source: {
        threadId: null,
        automationId: null,
        workId: null,
        responsibilityId,
      },
      state: 'done',
      mergedAt: clock,
      changed: {lines: 4, files: ['app.mjs']},
      sentBack: 0,
      regressed: false,
      audit: null,
      ...over,
    });
  }

  f.write(data);

  return ids;
}

test('the numbers count what the user did and what held after the merge', () => {
  const rec = (step: string, model: string, confidence?: 'high') =>
    ({
      step,
      at: 1,
      model,
      summary: '',
      proof: [],
      ...(confidence && {confidence}),
    }) as never;

  const w = (
    id: string,
    over: Partial<Parameters<typeof computeStats>[0][0]>,
  ) => ({
    id,
    mergedAt: 1,
    history: [
      rec('build', 'Claude Sonnet'),
      rec('verify', 'Claude Opus', 'high'),
    ],
    sentBack: 0,
    touches: 2,
    source: null,
    ...over,
  });

  const stats = computeStats([
    w('a', {}),
    w('b', {sentBack: 1, touches: 3}),
    w('c', {mergedAt: null}),
    w('d', {
      history: [rec('build', 'gpt-5'), rec('verify', 'gpt-5-mini', 'high')],
    }),
    // A regression follow-up of b.
    w('e', {
      mergedAt: null,
      source: {threadId: null, automationId: null, workId: 'b'},
    }),
  ]);

  assert.equal(stats.merged, 3);
  assert.equal(stats.firstTime, 2);
  assert.equal(stats.sentBack, 1);
  assert.equal(stats.touches, 11);
  assert.equal(stats.regressions, 1);
  assert.equal(stats.selfVerified, 3);
  assert.deepEqual(
    stats.calibration.find(c => c.confidence === 'high'),
    {confidence: 'high', merged: 3, regressed: 1},
  );

  assert.equal(modelFamily('claude-sonnet-5-5'), 'claude');
});

test('what a responsibility may do alone is worked out from its record, cautiously', () => {
  // Ten out of ten is not certainty.
  assert.ok(Math.abs(lowerBound(10, 10)! - 0.787) < 0.01);
  assert.ok(lowerBound(11, 11)! >= 0.8);
  // One bad in ten pulls it well down.
  assert.ok(lowerBound(9, 10)! < 0.66);
  assert.equal(lowerBound(0, 0), null);

  let at = 0;
  const w = (over: Partial<EarnWork>): EarnWork => ({
    id: randomUUID(),
    mergedAt: ++at,
    state: 'done',
    sentBack: 0,
    regressed: false,
    history: [],
    source: {responsibilityId: 'r'},
    changed: {lines: 10, files: ['src/a.ts']},
    ...over,
  });

  // Nothing yet: it has earned nothing, and everything it would merge alone is audited.
  const none = earn('r', []);
  assert.equal(none.holds, null);
  assert.equal(none.maxLines, null);
  assert.equal(none.auditPercent, 100);
  assert.equal(none.weekCap, 2);

  const work = [
    w({changed: {lines: 30, files: ['src/a.ts', 'lib/b.ts']}}),
    w({regressed: true, changed: {lines: 80, files: ['lib/c.ts']}}),
    w({changed: {lines: 12, files: ['src/d.ts']}}),
    w({changed: {lines: 20, files: ['docs/x.md']}}),
    // Still in its watch: not yet shown to hold.
    w({state: 'watching', changed: {lines: 500, files: ['docs/y.md']}}),
    // Someone else's.
    w({source: {responsibilityId: 'other'}}),
  ];

  const l = earn('r', work);
  // The bad merge started the count over.
  assert.equal(l.merged, 2);
  assert.equal(l.held, 2);
  assert.equal(l.maxLines, 20);
  assert.deepEqual(l.proven, ['docs/', 'src/']);
  // lib/ held once, but went wrong after that; it stays burned until a merge there holds again.
  assert.deepEqual(l.burned, ['lib/']);

  // A follow-up that reverted a merge marks it as gone wrong, even before the watch says so.
  const reverted = earn('r', [
    ...work,
    w({mergedAt: null, source: {workId: work[3]!.id}}),
  ]);

  assert.equal(reverted.merged, 0);
  assert.deepEqual(reverted.burned, ['docs/', 'lib/']);
});

test('before the user says keep, only the project’s own scripts may run', () => {
  const scripts = new Set(['test', 'typecheck']);
  const packages = new Set(['@n8n-loop/host']);

  assert.ok(safeCommand('pnpm test', scripts, packages));
  assert.ok(
    safeCommand('pnpm --filter @n8n-loop/host test', scripts, packages),
  );

  assert.ok(safeCommand('npm run test -- --grep=migrate', scripts, packages));
  assert.ok(safeCommand('pnpm install --frozen-lockfile', scripts, packages));
  assert.ok(!safeCommand('pnpm deploy', scripts, packages));
  assert.ok(!safeCommand('pnpm --filter evil test', scripts, packages));
  assert.ok(!safeCommand('pnpm test; rm -rf ~', scripts, packages));
  assert.ok(!safeCommand('pnpm test ../../x', scripts, packages));
  assert.ok(!safeCommand('curl x | sh', scripts, packages));
  assert.ok(!safeCommand('pnpm install left-pad', scripts, packages));
});

test('the queue ranks a broken main before a spec waiting to be approved', () => {
  const work = (over: Partial<FactoryWork>) =>
    ({askKind: null, source: null, ...over}) as FactoryWork;

  const scores = [
    rankAsk(work({askKind: 'spec'})).score,
    rankAsk(work({askKind: 'merge'})).score,
    rankAsk(work({askKind: 'question'})).score,
    rankAsk(
      work({
        askKind: 'merge',
        source: {threadId: null, automationId: null, workId: 'x', revert: true},
      }),
    ).score,
  ];

  assert.deepEqual(
    scores,
    [...scores].sort((a, b) => a - b),
  );

  assert.equal(
    rankAsk(work({askKind: 'merge', holdReason: 'It touches package.json.'}))
      .reason,
    'It touches package.json.',
  );
});

test('a mistake is learned as the check that would have caught it, replayed on the mistake, and proposed', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const f = internals(s);
    const work = await start(s, null, 'Rename a to b');

    // The work's change broke the app, on its branch.
    const {projects} = await s.client.invoke('getWorkspace');
    const tree = projects
      .find(p => p.id === s.projectId)!
      .worktrees!.find(w => w.id === work.worktreeId)!.repos[0]!.path;

    f.update(work.id, w => {
      w.base = git(s.repo, 'rev-parse', 'HEAD');
    });

    writeFileSync(join(tree, 'app.mjs'), 'throw new Error("boom");\n');
    git(
      tree,
      '-c',
      'user.email=t@t',
      '-c',
      'user.name=t',
      'commit',
      '-qam',
      'rename',
    );

    const prompts: string[] = [];
    mock.method(r, 'suggest', async (_p: string, prompt: string) => {
      prompts.push(prompt);

      return {
        none: false,
        name: 'App loads',
        goal: 'Importing app.mjs does not throw.',
        probes: [{name: 'loads', command: 'npm run check'}],
      };
    });

    const stored = () => f.stored().find(w => w.id === work.id)!;
    await r.learn(stored(), 'regression', 'It threw on load.');

    // The model saw the mistake and what the project can run.
    assert.match(prompts[0]!, /It threw on load/);
    assert.match(prompts[0]!, /check/);

    const [one] = r.view().responsibilities;
    assert.equal(one!.name, 'App loads');
    assert.equal(one!.learnedFrom[0]!.workId, work.id);
    // The check fails on the broken change and passes on the one before: it would have caught it.
    assert.equal(one!.replay!.failedOnBad, true);
    assert.equal(one!.replay!.passedOnGood, true);
    assert.equal(one!.status, 'proposed');
    // Nothing is earned yet.
    assert.equal(one!.merge, 'ask');
    assert.equal(one!.limits.holds, null);

    // The same mistake, found another way, teaches nothing new.
    await r.learn(stored(), 'sent-back', 'Sent back.');
    assert.equal(r.view().responsibilities.length, 1);
    assert.equal(prompts.length, 1);

    // The user keeps it: it goes into the repository for review.
    await r.answer(one!.id, 'keep');
    assert.equal(r.find(one!.id)!.status, 'kept');
    assert.match(
      readFileSync(
        join(s.repo, '.factory', 'responsibilities', `${one!.slug}.md`),
        'utf8',
      ),
      /It threw on load/,
    );

    // Another mistake of the same kind is more evidence for it; a check that isn't one of the project's scripts
    // isn't added to a kept one.
    const second = await start(s, null, 'Tidy');
    mock.method(r, 'suggest', async () => ({
      none: false,
      existingId: one!.id,
      name: 'App loads',
      goal: '',
      probes: [{name: 'wipe', command: 'rm -rf node_modules && npm test'}],
    }));

    await r.learn(
      f.stored().find(w => w.id === second.id)!,
      'audit-bad',
      'Broke the import again.',
    );

    const after = r.find(one!.id)!;
    assert.equal(after.learnedFrom.length, 2);
    assert.deepEqual(
      after.probes.map(p => p.command),
      ['npm run check'],
    );

    // A mistake no command could catch teaches nothing.
    const third = await start(s, null, 'Copy');
    mock.method(r, 'suggest', async () => ({
      none: true,
      name: '',
      goal: '',
      probes: [],
    }));

    await r.learn(
      f.stored().find(w => w.id === third.id)!,
      'sent-back',
      'Wrong wording.',
    );

    assert.equal(r.view().responsibilities.length, 1);

    // Declined: kept on file, so it isn't proposed again, and never checked.
    await r.answer(one!.id, 'decline');
    assert.equal(r.find(one!.id)!.status, 'declined');
  } finally {
    await s.close();
  }
});

test('a check whose command is not the project’s own waits for the user before it runs', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const work = await start(s, null);

    internals(s).update(work.id, w => {
      w.mergedAt = Date.now();
    });

    mock.method(r, 'suggest', async () => ({
      none: false,
      name: 'Loads',
      goal: 'It loads.',
      probes: [LOADS],
    }));

    await r.learn(
      internals(s)
        .stored()
        .find(w => w.id === work.id)!,
      'regression',
      'It threw.',
    );

    const [one] = r.view().responsibilities;
    assert.equal(one!.status, 'learning');
    assert.equal(one!.replay, null);
  } finally {
    await s.close();
  }
});

test('a failing probe starts work once, and says so in a signal', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const id = await kept(s);

    // Green: no work, one "passes" signal.
    const green = await r.check(id);
    assert.deepEqual(
      green.map(x => x.kind),
      ['check-passed'],
    );

    assert.equal(factoryOf(s.host.context).stored().length, 0);

    // Break main.
    writeFileSync(join(s.repo, 'app.mjs'), 'throw new Error("boom");\n');
    git(s.repo, 'commit', '-qam', 'break it');

    const red = await r.check(id);
    assert.equal(red[0]!.kind, 'check-failed');
    assert.equal(red[0]!.action, 'started-work');
    assert.match(readFileSync(red[0]!.evidence!, 'utf8'), /boom/);

    const [work] = factoryOf(s.host.context).stored();
    assert.equal(work!.source?.responsibilityId, id);
    assert.match(work!.goal, /"loads" fails on main/);
    assert.equal(work!.source?.revert, undefined);

    // Still failing: the same problem has open work, so nothing new starts.
    const again = await r.check(id);
    assert.equal(again[0]!.action, 'already-open');
    assert.equal(factoryOf(s.host.context).stored().length, 1);
    assert.equal(r.find(id)!.ok, false);
    assert.deepEqual(r.find(id)!.failing, ['loads']);
  } finally {
    await s.close();
  }
});

test('a break after a merge opens the revert first and counts against the merge', async () => {
  const s = await setUp();

  try {
    const factory = factoryOf(s.host.context);
    const r = responsibilitiesOf(s.host.context);
    const id = await kept(s);
    await r.check(id);

    // A merged piece of work, from this responsibility, lands after the green check.
    const earlier = await factory.start(
      {projectId: s.projectId, goal: 'Rename a to b'},
      {
        threadId: null,
        automationId: null,
        workId: null,
        responsibilityId: id,
        fingerprint: 'other',
      },
    );

    internals(s).update(earlier.id, w => {
      w.mergedAt = Date.now() + 5;
      w.state = 'done';
    });

    writeFileSync(join(s.repo, 'app.mjs'), 'throw new Error("boom");\n');
    git(s.repo, 'commit', '-qam', 'rename');

    const [signal] = await r.check(id);
    assert.equal(signal!.action, 'started-work');

    const followUp = factory.stored().find(w => w.id === signal!.workId)!;
    assert.equal(followUp.source?.revert, true);
    assert.equal(followUp.source?.workId, earlier.id);
    assert.match(followUp.goal, /^Revert "Rename a to b"/);
    assert.equal(
      factory.stored().find(w => w.id === earlier.id)!.regressed,
      true,
    );
  } finally {
    await s.close();
  }
});

test('a responsibility with no record may start little work in a week', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const id = await kept(s);

    writeFileSync(join(s.repo, 'app.mjs'), 'throw new Error("boom");\n');
    git(s.repo, 'commit', '-qam', 'break it');

    const finish = () => {
      for (const w of internals(s).stored())
        internals(s).update(w.id, x => {
          x.state = 'done';
        });
    };

    // Two, with nothing held yet; finishing each so it no longer counts as open.
    assert.equal((await r.check(id))[0]!.action, 'started-work');
    finish();
    assert.equal((await r.check(id))[0]!.action, 'started-work');
    finish();
    assert.equal((await r.check(id))[0]!.action, 'held-budget');
    assert.equal(internals(s).stored().length, 2);
    assert.equal(r.view().responsibilities[0]!.limits.weekCap, 2);
  } finally {
    await s.close();
  }
});

test('the simulator scores detection against what it broke', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const id = await kept(s);
    const report = await r.simulate(id, {injected: 3, clean: 2});

    assert.equal(report.rounds.length, 5);
    assert.equal(report.injected, 3);
    assert.equal(report.caught, 3);
    assert.equal(report.recall, 1);
    assert.equal(report.clean, 2);
    assert.equal(report.falseAlarms, 0);

    // It broke things in scratch worktrees only: main, its branches and the worktree list are as they were.
    assert.equal(git(s.repo, 'branch', '--list', 'sim/*'), '');
    assert.equal(git(s.repo, 'status', '--porcelain', '--', 'app.mjs'), '');
    assert.equal(
      readFileSync(join(s.repo, 'app.mjs'), 'utf8'),
      'export const a = 1;\n',
    );

    assert.equal(git(s.repo, 'worktree', 'list').split('\n').length, 1);

    // Simulated signals never start real work.
    assert.equal(factoryOf(s.host.context).stored().length, 0);

    const {signals} = await s.client.invoke('listResponsibilities');
    assert.equal(signals.filter(x => x.source === 'simulated').length, 5);
    assert.ok(signals.every(x => x.workId === null));
  } finally {
    await s.close();
  }
});

test('the simulator reports a miss when the probes do not look', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const id = await kept(s, {probes: [{name: 'blind', command: 'true'}]});
    const report = await r.simulate(id, {injected: 2, clean: 0});
    assert.equal(report.missed, 2);
    assert.equal(report.recall, 0);
  } finally {
    await s.close();
  }
});

test('merging alone is proposed once its record is good enough, granted only with a yes, and lost at once', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const id = await kept(s);
    await start(s, id);

    // Ten held merges are not enough to be sure of 80%.
    const ten = merged(s, id, 10);
    r.outcome(ten.at(-1)!, 'clean');
    assert.equal(r.find(id)!.proposal, null);

    const [eleventh] = merged(s, id, 1);
    r.outcome(eleventh!, 'clean');
    assert.match(r.find(id)!.proposal!.reason, /11 of its 11 merges held/);
    assert.equal(r.find(id)!.merge, 'ask');

    r.answerProposal(id, true);
    assert.equal(r.find(id)!.merge, 'auto-if');

    // One that didn't hold: back to asking, and the count starts over.
    internals(s).update(eleventh!, w => {
      w.regressed = true;
    });

    r.outcome(eleventh!, 'regression');
    const down = r.find(id)!;
    assert.equal(down.merge, 'ask');
    assert.equal(r.limits(down).merged, 0);
    assert.equal(r.limits(down).auditPercent, 100);
    assert.deepEqual(
      down.ladder.map(e => e.kind),
      ['demoted', 'raised', 'proposed'],
    );
  } finally {
    await s.close();
  }
});

test('after a no, merging alone is asked about again only after five more held merges', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const id = await kept(s);
    await start(s, id);

    r.outcome(merged(s, id, 11).at(-1)!, 'clean');
    r.answerProposal(id, false);
    assert.equal(r.find(id)!.merge, 'ask');

    r.outcome(merged(s, id, 4).at(-1)!, 'clean');
    assert.equal(r.find(id)!.proposal, null);

    r.outcome(merged(s, id, 1)[0]!, 'clean');
    assert.notEqual(r.find(id)!.proposal, null);
  } finally {
    await s.close();
  }
});

test('merging alone is not proposed while the simulator says detection is poor', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const id = await kept(s, {probes: [{name: 'blind', command: 'true'}]});
    await r.simulate(id, {injected: 5, clean: 0});
    await start(s, id);

    r.outcome(merged(s, id, 12).at(-1)!, 'clean');
    assert.equal(r.find(id)!.proposal, null);
  } finally {
    await s.close();
  }
});

test('a merge alone stays inside what its record has shown: size, folders and what Verify said', async () => {
  const s = await setUp();

  try {
    const factory = factoryOf(s.host.context);
    const r = responsibilitiesOf(s.host.context);
    const id = await kept(s, {merge: 'auto-if'});
    const started = await start(s, id, 'Tweak things');

    // Its record: changes of up to 4 lines at the top of the repository held.
    merged(s, id, 3);

    const stored = factory.stored().find(w => w.id === started.id)!;
    const {projects} = await s.client.invoke('getWorkspace');

    const tree = projects
      .find(p => p.id === s.projectId)!
      .worktrees!.find(w => w.id === started.worktreeId)!.repos[0]!.path;

    const verify = (confidence?: 'low' | 'high') =>
      [
        {
          step: 'verify',
          at: 1,
          model: null,
          summary: '',
          proof: [],
          confidence,
        },
      ] as never;

    const commit = (file: string, text: string) => {
      mkdirSync(join(tree, file, '..'), {recursive: true});
      writeFileSync(join(tree, file), text);
      git(tree, 'add', '-A');
      git(
        tree,
        '-c',
        'user.email=t@t',
        '-c',
        'user.name=t',
        'commit',
        '-qm',
        file,
      );
    };

    const decide = (over: Partial<StoredWork> = {}) =>
      r.decide({...stored, history: verify('high'), ...over}, tree);

    commit('small.mjs', 'export const b = 2;\n');
    const ok = await decide();
    assert.equal(ok.auto, true);
    // The change is measured, so the next limits can be learned from it.
    assert.deepEqual(ok.changed, {lines: 1, files: ['small.mjs']});

    assert.match(
      (await decide({history: verify('low')})).hold!,
      /low-confidence/,
    );

    assert.match((await decide({history: verify()})).hold!, /no confidence/);

    commit('lib/x.mjs', 'export const x = 1;\n');
    assert.match((await decide()).hold!, /lib\/.*none of its merges has held/);

    // A merge into lib/ went wrong, then another at the top held: lib/ is burned.
    merged(s, id, 1, {
      regressed: true,
      changed: {lines: 2, files: ['lib/y.mjs']},
    });

    merged(s, id, 1);
    assert.match(
      (await decide()).hold!,
      /lib\/, where a change of its went wrong/,
    );

    commit('big.mjs', `${'export const x = 1;\n'.repeat(9)}`);
    assert.match(
      (await decide()).hold!,
      /11 lines; the largest of its merges that held was 4/,
    );

    // Work with no responsibility, or one that asks, never merges alone.
    const none = await decide({source: null});
    assert.equal(none.auto, false);
    assert.equal(none.hold, null);
  } finally {
    await s.close();
  }
});

test('a step may be refused about as often as this project’s steps have needed, then it stops', async () => {
  const s = await setUp();

  try {
    const factory = factoryOf(s.host.context);
    const id = await kept(s);
    const work = await start(s, id, 'Make it faster');

    // No record yet: five.
    assert.equal(
      responsibilitiesOf(s.host.context).maxTries(factory.stored()[0]!),
      5,
    );

    // Spec with no spec.md: refused.
    for (let i = 0; i < 4; i++) {
      const refused = await factory.finishStep(work.threadId!, {
        step: 'spec',
        summary: 'done',
      });

      assert.equal(refused.ok, false);
      assert.equal(factory.stored()[0]!.state, 'running');
    }

    const last = await factory.finishStep(work.threadId!, {
      step: 'spec',
      summary: 'done',
    });

    assert.match(last.message, /the limit/);
    assert.equal(factory.stored()[0]!.state, 'needs-you');
    assert.equal(factory.stored()[0]!.askKind, 'stopped');
    assert.match(factory.stored()[0]!.ask!, /refused 5 times/);
  } finally {
    await s.close();
  }
});

test('a bad audit drops a responsibility back to asking, and the briefing says what it decided', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const id = await kept(s, {merge: 'auto-if'});
    const w = await start(s, id, 'Quiet fix');

    internals(s).update(w.id, x => {
      x.mergedAt = Date.now();
      x.state = 'done';
      x.autoMerged = true;
      x.audit = 'pending';
    });

    const brief = r.briefing(s.projectId, 0);
    assert.equal(brief.decided.length, 1);
    assert.equal(brief.unsure[0]!.note, 'Waiting for your audit.');

    const audited = await s.client.invoke(
      'auditFactoryWork',
      w.id,
      false,
      'Broke the title',
    );

    assert.equal(audited.audit, 'bad');
    assert.equal(r.find(id)!.merge, 'ask');
    assert.equal(r.find(id)!.ladder[0]!.kind, 'demoted');

    await assert.rejects(
      s.client.invoke('auditFactoryWork', w.id, true),
      /isn't waiting for an audit/,
    );

    assert.equal(existsSync(join(s.repo, '.factory')), true);
  } finally {
    await s.close();
  }
});

async function questioned() {
  const s = await setUp();

  const factory = factoryOf(s.host.context) as unknown as {
    update(id: string, f: (w: StoredWork) => void): void;
    stored(): StoredWork[];
    question(
      w: StoredWork,
      input: {
        step: string;
        summary: string;
        answers?: unknown[];
        proceed?: string;
      },
      dir: string,
      tree: string,
    ): Promise<{held: string | null; note: string | null}>;
  };

  const r = responsibilitiesOf(s.host.context);
  const rid = await kept(s);
  writeFileSync(join(s.repo, 'app.mjs'), 'throw new Error("boom");\n');
  git(s.repo, 'commit', '-qam', 'break it');
  await r.check(rid);
  const id = factory.stored()[0]!.id;
  factory.update(id, w => {
    w.step = 'build';
    w.base = git(s.repo, 'rev-parse', 'HEAD');
  });

  const q = questionersOf(s.host.context);

  mock.method(q, 'ask', async () => [
    {
      id: 'q1',
      step: 'build',
      round: 1,
      text: 'What about the other caller?',
      why: 'It would break.',
      must: true,
    },
    {
      id: 'q2',
      step: 'build',
      round: 1,
      text: 'Is the old flag still read?',
      why: 'Dead code.',
      must: false,
    },
  ]);

  const outcome = (more: {answers?: unknown[]; proceed?: string} = {}) =>
    factory.question(
      factory.stored().find(w => w.id === id)!,
      {step: 'build', summary: 'did it', ...more},
      join(s.repo, '.factory'),
      s.repo,
    );

  const call = async (more: {answers?: unknown[]; proceed?: string} = {}) =>
    (await outcome(more)).held;

  const work = () => factory.stored().find(w => w.id === id)!;
  const byId = (qid: string) => work().questions!.find(x => x.id === qid)!;

  return {s, q, call, outcome, work, byId};
}

test('a questioner and the agent go back and forth until the questioner is satisfied', async () => {
  const {s, q, call, work, byId} = await questioned();

  try {
    assert.match((await call())!, /other caller/);
    assert.equal(work().questioning, 'build');
    assert.equal(work().tries, 0);

    // A must-answer question can't be skipped, not even to move on.
    assert.match((await call({proceed: 'sure'}))!, /Answer these/);

    // First answers: it is satisfied with q2 and follows up on q1.
    const replies = [
      new Map([
        ['q1', 'Which file is the other caller in?'],
        ['q2', null],
      ]),
      new Map([['q1', null]]),
    ];

    mock.method(q, 'reply', async () => replies.shift()!);

    const held = await call({
      answers: [
        {id: 'q1', answer: 'There is none.'},
        {id: 'q2', answer: 'Removed it.', changed: true},
      ],
    });

    assert.match(held!, /satisfied with 1/);
    assert.match(held!, /Which file is the other caller in/);
    assert.equal(byId('q2').status, 'closed');
    // It said it changed something, but nothing in the work moved: the host doesn't count it.
    assert.equal(byId('q2').claimedChanged, true);
    assert.equal(byId('q2').changed, false);
    assert.deepEqual(
      byId('q1').turns!.map(t => t.from),
      ['agent', 'questioner'],
    );

    // The agent fixes the caller for real and answers again; the questioner is satisfied and the step goes on.
    writeFileSync(join(s.repo, 'caller.mjs'), 'export const fixed = true;\n');
    assert.equal(
      await call({
        answers: [
          {id: 'q1', answer: 'Found it in caller.mjs; fixed.', changed: true},
        ],
      }),
      null,
    );

    assert.equal(byId('q1').status, 'closed');
    assert.equal(byId('q1').changed, true);
    assert.equal(work().questioning, null);
    assert.equal(work().exchanges, 2);
  } finally {
    await s.close();
  }
});

test('the agent decides: it can move on over an open question, and that is kept', async () => {
  const {s, q, call, work, byId} = await questioned();

  try {
    await call();
    mock.method(
      q,
      'reply',
      async () => new Map([['q1', 'Prove it: which callers did you grep?']]),
    );

    assert.match(
      (await call({answers: [{id: 'q1', answer: 'There is none.'}]}))!,
      /You decide/,
    );

    assert.equal(
      await call({
        proceed:
          'Grepped every import of the module; the only caller is the one changed.',
      }),
      null,
    );

    assert.equal(byId('q1').status, 'overruled');
    assert.match(byId('q1').overruledWhy!, /Grepped/);
    // q2 was never answered and the agent moved on over it too.
    assert.equal(byId('q2').status, 'overruled');
    assert.equal(work().questioning, null);
  } finally {
    await s.close();
  }
});

test('the questioner stops after its last exchange and leaves the call to the agent', async () => {
  const {s, q, call, byId} = await questioned();

  try {
    await call();
    let read = 0;
    mock.method(q, 'reply', async () => {
      read += 1;

      return new Map([['q1', `follow-up ${read}`]]);
    });

    const answer = {answers: [{id: 'q1', answer: 'Still none.'}]};
    await call(answer);
    await call(answer);
    assert.match((await call(answer))!, /last word/);
    assert.match((await call(answer))!, /has had its say/);
    assert.equal(read, 3);
    assert.equal(byId('q1').status, 'open');
    assert.equal(await call({proceed: 'Checked three times.'}), null);
  } finally {
    await s.close();
  }
});

test('each time a questioner is sent is kept on the work, with what it came back with', async () => {
  const {s, q, call, work} = await questioned();

  try {
    await call();
    mock.method(
      q,
      'reply',
      async () =>
        new Map([
          ['q1', null],
          ['q2', null],
        ]),
    );

    await call({
      answers: [
        {id: 'q1', answer: 'None.'},
        {id: 'q2', answer: 'Gone.'},
      ],
    });

    const runs = work().questionerRuns!;
    assert.deepEqual(
      runs.map(r => [r.step, r.kind, r.outcome, r.count ?? null]),
      [
        ['build', 'ask', 'asked', 2],
        ['build', 'reply', 'satisfied', null],
      ],
    );

    assert.ok(runs.every(r => r.endedAt !== null && r.endedAt >= r.at));
  } finally {
    await s.close();
  }
});

test('a questioner that fails is shown as failed, with why, and never holds the step', async () => {
  const {s, q, outcome, work} = await questioned();

  try {
    mock.method(q, 'ask', async () => {
      throw new Error("Invalid schema for response_format 'questions'");
    });

    const out = await outcome();
    assert.equal(out.held, null);
    assert.match(out.note!, /couldn't read Build/);
    assert.match(out.note!, /Invalid schema/);
    assert.equal(work().questioning ?? null, null);

    const [run] = work().questionerRuns!;
    assert.equal(run!.outcome, 'failed');
    assert.match(run!.error!, /Invalid schema/);
  } finally {
    await s.close();
  }
});
