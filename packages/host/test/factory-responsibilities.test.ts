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
import type {FactoryWork} from '@n8n-loop/protocol/host-api/factory';
import {
  DEFAULT_AUTHORITY,
  DEFAULT_BUDGET,
  rankAsk,
  type ResponsibilityInput,
} from '@n8n-loop/protocol/host-api/factory-responsibility';

import {questionersOf} from '../src/factory-questions.ts';
import {responsibilitiesOf} from '../src/factory-responsibilities.ts';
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

  const close = async () => {
    factoryOf(host.context).stopWatching();
    client.close();
    await host.dispose(100);
  };

  return {host, client, repo, projectId, close};
}

const input = (
  projectId: string,
  over: Partial<ResponsibilityInput> = {},
): ResponsibilityInput => ({
  projectId,
  name: 'Main stays green',
  goal: 'The app loads.',
  probes: [
    {
      name: 'loads',
      command: 'node --input-type=module -e "import(\'./app.mjs\')"',
      timeoutSec: 30,
    },
  ],
  everyMinutes: 60,
  authority: {...DEFAULT_AUTHORITY, merge: 'ask'},
  budget: {...DEFAULT_BUDGET},
  enabled: true,
  ...over,
});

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

test('a failing probe starts work once, and says so in a signal', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const saved = await r.save(null, input(s.projectId));

    // Policy is written into the repository for review.
    assert.match(
      readFileSync(
        join(s.repo, '.factory', 'responsibilities', `${saved.slug}.md`),
        'utf8',
      ),
      /Main stays green/,
    );

    // Green: no work, one "passes" signal.
    const green = await r.check(saved.id);
    assert.deepEqual(
      green.map(x => x.kind),
      ['check-passed'],
    );

    assert.equal(factoryOf(s.host.context).stored().length, 0);

    // Break main.
    writeFileSync(join(s.repo, 'app.mjs'), 'throw new Error("boom");\n');
    git(s.repo, 'commit', '-qam', 'break it');

    const red = await r.check(saved.id);
    assert.equal(red[0]!.kind, 'check-failed');
    assert.equal(red[0]!.action, 'started-work');
    assert.match(readFileSync(red[0]!.evidence!, 'utf8'), /boom/);

    const [work] = factoryOf(s.host.context).stored();
    assert.equal(work!.source?.responsibilityId, saved.id);
    assert.match(work!.goal, /"loads" fails on main/);
    assert.equal(work!.source?.revert, undefined);

    // Still failing: the same problem has open work, so nothing new starts.
    const again = await r.check(saved.id);
    assert.equal(again[0]!.action, 'already-open');
    assert.equal(factoryOf(s.host.context).stored().length, 1);
    assert.equal(r.find(saved.id)!.ok, false);
    assert.deepEqual(r.find(saved.id)!.failing, ['loads']);
  } finally {
    await s.close();
  }
});

test('a break after a merge opens the revert first and counts against the merge', async () => {
  const s = await setUp();

  try {
    const factory = factoryOf(s.host.context);
    const r = responsibilitiesOf(s.host.context);
    const saved = await r.save(null, input(s.projectId));
    await r.check(saved.id);

    // A merged piece of work, from this responsibility, lands after the green check.
    const earlier = await factory.start(
      {projectId: s.projectId, goal: 'Rename a to b'},
      {
        threadId: null,
        automationId: null,
        workId: null,
        responsibilityId: saved.id,
        fingerprint: 'other',
      },
    );

    (
      factory as unknown as {
        update(id: string, f: (w: StoredWork) => void): void;
      }
    ).update(earlier.id, w => {
      w.mergedAt = Date.now() + 5;
      w.state = 'done';
    });

    writeFileSync(join(s.repo, 'app.mjs'), 'throw new Error("boom");\n');
    git(s.repo, 'commit', '-qam', 'rename');

    const [signal] = await r.check(saved.id);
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

test('a responsibility cannot start more work than its week allows', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);

    const saved = await r.save(
      null,
      input(s.projectId, {budget: {...DEFAULT_BUDGET, maxWorkPerWeek: 1}}),
    );

    writeFileSync(join(s.repo, 'app.mjs'), 'throw new Error("boom");\n');
    git(s.repo, 'commit', '-qam', 'break it');

    assert.equal((await r.check(saved.id))[0]!.action, 'started-work');

    // Finish that work so it no longer counts as open; the week's budget is what stops the next one.
    const factory = factoryOf(s.host.context) as unknown as {
      update(id: string, f: (w: StoredWork) => void): void;
      stored(): StoredWork[];
    };

    factory.update(factory.stored()[0]!.id, w => {
      w.state = 'done';
    });

    assert.equal((await r.check(saved.id))[0]!.action, 'held-budget');
    assert.equal(factory.stored().length, 1);
  } finally {
    await s.close();
  }
});

test('the simulator scores detection against what it broke', async () => {
  const s = await setUp();

  try {
    const r = responsibilitiesOf(s.host.context);
    const saved = await r.save(null, input(s.projectId));
    const report = await r.simulate(saved.id, {injected: 3, clean: 2});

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

    const saved = await r.save(
      null,
      input(s.projectId, {
        probes: [{name: 'blind', command: 'true'}],
      }),
    );

    const report = await r.simulate(saved.id, {injected: 2, clean: 0});
    assert.equal(report.missed, 2);
    assert.equal(report.recall, 0);
  } finally {
    await s.close();
  }
});

test('the ladder rises only with a yes, after enough clean merges, and falls at once', async () => {
  const s = await setUp();

  try {
    const factory = factoryOf(s.host.context);
    const r = responsibilitiesOf(s.host.context);

    const saved = await r.save(
      null,
      input(s.projectId, {
        authority: {...DEFAULT_AUTHORITY, merge: 'ask', raiseAfter: 2},
      }),
    );

    const piece = async (goal: string) =>
      factory.start(
        {projectId: s.projectId, goal},
        {
          threadId: null,
          automationId: null,
          workId: null,
          responsibilityId: saved.id,
        },
      );

    const a = await piece('First change');
    const b = await piece('Second change');

    r.outcome(a.id, 'clean');
    assert.equal(r.find(saved.id)!.proposal, null);
    r.outcome(b.id, 'clean');
    assert.match(r.find(saved.id)!.proposal!.reason, /2 merges in a row/);
    assert.equal(r.find(saved.id)!.authority.merge, 'ask');

    // Saving the form doesn't raise it.
    await r.save(
      saved.id,
      input(s.projectId, {authority: {...DEFAULT_AUTHORITY, merge: 'auto-if'}}),
    );

    assert.equal(r.find(saved.id)!.authority.merge, 'ask');

    r.answerProposal(saved.id, true);
    assert.equal(r.find(saved.id)!.authority.merge, 'auto-if');

    r.outcome(a.id, 'regression');
    const down = r.find(saved.id)!;
    assert.equal(down.authority.merge, 'ask');
    assert.equal(down.clean, 0);
    assert.deepEqual(
      down.ladder.map(e => e.kind),
      ['demoted', 'raised', 'proposed'],
    );
  } finally {
    await s.close();
  }
});

test('a raise is not proposed while the simulator says detection is poor', async () => {
  const s = await setUp();

  try {
    const factory = factoryOf(s.host.context);
    const r = responsibilitiesOf(s.host.context);

    const saved = await r.save(
      null,
      input(s.projectId, {
        probes: [{name: 'blind', command: 'true'}],
        authority: {...DEFAULT_AUTHORITY, merge: 'ask', raiseAfter: 1},
      }),
    );

    await r.simulate(saved.id, {injected: 5, clean: 0});

    const a = await factory.start(
      {projectId: s.projectId, goal: 'A change'},
      {
        threadId: null,
        automationId: null,
        workId: null,
        responsibilityId: saved.id,
      },
    );

    r.outcome(a.id, 'clean');
    assert.equal(r.find(saved.id)!.proposal, null);
  } finally {
    await s.close();
  }
});

test('authority decides from the change itself: size, paths and what Verify said', async () => {
  const s = await setUp();

  try {
    const factory = factoryOf(s.host.context);
    const r = responsibilitiesOf(s.host.context);

    const saved = await r.save(
      null,
      input(s.projectId, {
        authority: {...DEFAULT_AUTHORITY, merge: 'ask', maxLines: 5},
      }),
    );

    const started = await factory.start(
      {projectId: s.projectId, goal: 'Tweak things'},
      {
        threadId: null,
        automationId: null,
        workId: null,
        responsibilityId: saved.id,
      },
    );

    // Raise it directly: this test is about the conditions, not the ladder.
    r.outcome(started.id, 'clean');
    const all = JSON.parse(
      readFileSync(
        join(s.host.context.env.dataDir, 'responsibilities.json'),
        'utf8',
      ),
    );

    all.responsibilities[0].authority.merge = 'auto-if';
    writeFileSync(
      join(s.host.context.env.dataDir, 'responsibilities.json'),
      JSON.stringify(all),
    );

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

    commit('small.mjs', 'export const b = 2;\n');
    assert.deepEqual(
      await r.decide({...stored, history: verify('high')}, tree),
      {auto: true, hold: null},
    );

    assert.match(
      (await r.decide({...stored, history: verify('low')}, tree)).hold!,
      /low-confidence/,
    );

    assert.match(
      (await r.decide({...stored, history: verify()}, tree)).hold!,
      /no confidence/,
    );

    commit('package.json', '{}\n');
    assert.match(
      (await r.decide({...stored, history: verify('high')}, tree)).hold!,
      /package\.json.*off limits/,
    );

    commit('big.mjs', `${'export const x = 1;\n'.repeat(9)}`);
    assert.match(
      (await r.decide({...stored, history: verify('high')}, tree)).hold!,
      /lines/,
    );

    // Work with no responsibility, or one that asks, never merges alone.
    assert.deepEqual(
      await r.decide({...stored, source: null, history: verify('high')}, tree),
      {auto: false, hold: null},
    );
  } finally {
    await s.close();
  }
});

test('a responsibility stops its work after too many refused steps', async () => {
  const s = await setUp();

  try {
    const factory = factoryOf(s.host.context);
    const r = responsibilitiesOf(s.host.context);

    const saved = await r.save(
      null,
      input(s.projectId, {budget: {...DEFAULT_BUDGET, maxTries: 2}}),
    );

    const work = await factory.start(
      {projectId: s.projectId, goal: 'Make it faster'},
      {
        threadId: null,
        automationId: null,
        workId: null,
        responsibilityId: saved.id,
      },
    );

    // Spec with no spec.md: refused.
    const first = await factory.finishStep(work.threadId!, {
      step: 'spec',
      summary: 'done',
    });

    assert.equal(first.ok, false);
    assert.equal(factory.stored()[0]!.state, 'running');

    const second = await factory.finishStep(work.threadId!, {
      step: 'spec',
      summary: 'done',
    });

    assert.match(second.message, /the limit/);
    assert.equal(factory.stored()[0]!.state, 'needs-you');
    assert.equal(factory.stored()[0]!.askKind, 'stopped');
    assert.match(factory.stored()[0]!.ask!, /refused 2 times/);
  } finally {
    await s.close();
  }
});

test('a bad audit drops a responsibility back to asking, and the briefing says what it decided', async () => {
  const s = await setUp();

  try {
    const factory = factoryOf(s.host.context);
    const r = responsibilitiesOf(s.host.context);
    const saved = await r.save(null, input(s.projectId));

    const w = await factory.start(
      {projectId: s.projectId, goal: 'Quiet fix'},
      {
        threadId: null,
        automationId: null,
        workId: null,
        responsibilityId: saved.id,
      },
    );

    (
      factory as unknown as {
        update(id: string, f: (w: StoredWork) => void): void;
      }
    ).update(w.id, x => {
      x.mergedAt = Date.now();
      x.state = 'done';
      x.autoMerged = true;
      x.audit = 'pending';
    });

    // Ladder at auto-if first.
    const file = join(s.host.context.env.dataDir, 'responsibilities.json');
    const all = JSON.parse(readFileSync(file, 'utf8'));
    all.responsibilities[0].authority.merge = 'auto-if';
    writeFileSync(file, JSON.stringify(all));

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
    assert.equal(r.find(saved.id)!.authority.merge, 'ask');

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
      model: string | null,
    ): Promise<string | null>;
  };

  const r = responsibilitiesOf(s.host.context);
  const saved = await r.save(null, input(s.projectId));
  writeFileSync(join(s.repo, 'app.mjs'), 'throw new Error("boom");\n');
  git(s.repo, 'commit', '-qam', 'break it');
  await r.check(saved.id);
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

  const call = (more: {answers?: unknown[]; proceed?: string} = {}) =>
    factory.question(
      factory.stored().find(w => w.id === id)!,
      {step: 'build', summary: 'did it', ...more},
      join(s.repo, '.factory'),
      s.repo,
      null,
    );

  const work = () => factory.stored().find(w => w.id === id)!;
  const byId = (qid: string) => work().questions!.find(x => x.id === qid)!;

  return {s, q, call, work, byId};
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
