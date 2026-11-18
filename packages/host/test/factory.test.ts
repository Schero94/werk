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
import {LOAD_SKILL, WRITE_SKILL} from '@n8n-loop/protocol';

import {factoryOf} from '../src/factory.ts';
import {connectInMemory, createHost} from '../src/index.ts';
import {testEnv} from './host-env.ts';

const git = (dir: string, ...args: string[]) =>
  execFileSync('git', ['-C', dir, ...args], {encoding: 'utf8'}).trim();

const on = {enabled: true, merge: 'ask' as const, modelId: null};

async function setUp({model = false} = {}) {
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

  if (model) {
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
  }

  // Turns would call a model: record what each one is asked instead.
  const turns: {threadId: string; text: string}[] = [];
  mock.method(
    host.context,
    'startTurn',
    (threadId: string, m: {text: string}) => {
      turns.push({threadId, text: m.text});
    },
  );

  await client.invoke('createProject', {
    name: 'demo',
    sources: [{kind: 'folder', path: repo}],
  });

  const {projects} = await client.invoke('getWorkspace');
  const projectId = projects.find(p => p.name === 'demo')!.id;

  const close = async () => {
    factoryOf(host.context).stopWatching();
    client.close();
    await host.dispose(100);
  };

  return {host, client, repo, projectId, turns, close};
}

/** Starts a piece of work and gives back where its worktree and work folder are. */
async function started(s: Awaited<ReturnType<typeof setUp>>) {
  await s.client.invoke('saveFactory', s.projectId, on);
  const work = await s.client.invoke('startFactoryWork', {
    projectId: s.projectId,
    goal: 'Saving an empty title keeps the old one',
  });

  const {projects} = await s.client.invoke('getWorkspace');
  const tree = projects
    .find(p => p.id === s.projectId)!
    .worktrees!.find(w => w.id === work.worktreeId)!.repos[0]!.path;

  const dir = join(tree, '.factory', 'work', work.slug);
  mkdirSync(join(dir, 'proof'), {recursive: true});

  const factory = factoryOf(s.host.context);
  const finish = (input: Parameters<typeof factory.finishStep>[1]) =>
    factory.finishStep(work.threadId!, input);

  const write = (rel: string, text: string) =>
    writeFileSync(join(dir, rel), text);

  const shown = async () =>
    (await s.client.invoke('listFactory')).work.find(w => w.id === work.id)!;

  return {work, tree, dir, factory, finish, write, shown};
}

/** Adds a subagent run to the thread's events, in whichever step it's on when called. */
function subagents(s: Awaited<ReturnType<typeof setUp>>, threadId: string) {
  const reg = s.host.context.threads;
  const real = reg.peekEvents.bind(reg);
  const extra: never[] = [];
  mock.method(reg, 'peekEvents', (id: string) =>
    id === threadId ? [...real(id), ...extra] : real(id),
  );

  return (agent = 'explore') =>
    extra.push({type: 'agent.started', agent} as never);
}

test('Factory is off until turned on, and turning it on writes .factory/ with rules for every step', async () => {
  const {client, repo, projectId, close} = await setUp();

  const before = await client.invoke('listFactory');
  assert.deepEqual(before, {settings: [], work: []});
  await assert.rejects(
    client.invoke('startFactoryWork', {projectId, goal: 'Fix it'}),
    /off for this project/,
  );

  const view = await client.invoke('saveFactory', projectId, on);
  assert.deepEqual(view.settings, [
    {projectId, ...on, watchHours: 24, steps: []},
  ]);

  for (const f of ['README.md', 'memory.md'])
    assert.ok(existsSync(join(repo, '.factory', f)), f);
  // Mistakes are kept per piece, so parallel branches don't conflict on one shared file.
  assert.equal(existsSync(join(repo, '.factory', 'mistakes.md')), false);

  const folder = await client.invoke('factoryFolder', projectId);
  assert.equal(folder.exists, true);
  assert.deepEqual(
    folder.steps.map(s => s.step),
    ['spec', 'repro', 'build', 'prove', 'review', 'verify', 'pr', 'merge'],
  );

  assert.ok(folder.steps.every(s => s.rules.length > 0));
  // Skills are kept by n8n Loop, not committed: no skills folder per step.
  assert.equal(
    existsSync(join(repo, '.factory', 'steps', 'repro', 'skills')),
    false,
  );

  await close();
});

test('turning Factory on again keeps rules the team already edited', async () => {
  const {client, repo, projectId, close} = await setUp();

  await client.invoke('saveFactory', projectId, on);
  const rules = join(repo, '.factory', 'steps', 'build', 'RULES.md');
  const edited = '# Build\n\n- Only ours.\n';
  writeFileSync(rules, edited);

  await client.invoke('saveFactory', projectId, {...on, enabled: false});
  await client.invoke('saveFactory', projectId, on);
  assert.equal(readFileSync(rules, 'utf8'), edited);

  const folder = await client.invoke('factoryFolder', projectId);
  assert.deepEqual(folder.steps.find(s => s.step === 'build')?.rules, [
    'Only ours.',
  ]);

  await close();
});

test('Factory says why it cannot start work when there is no model', async () => {
  const {client, projectId, close} = await setUp();

  await client.invoke('saveFactory', projectId, on);
  await assert.rejects(
    client.invoke('startFactoryWork', {projectId, goal: 'Fix it'}),
    /no model to run Factory on/,
  );

  assert.deepEqual((await client.invoke('listFactory')).work, []);

  await close();
});

test('work starts on its own branch and worktree, in a thread marked as Factory work', async () => {
  const s = await setUp({model: true});
  const {work, tree} = await started(s);

  assert.match(work.branch, /^factory\/saving-an-empty-title-keeps-the-/);
  assert.equal(git(tree, 'branch', '--show-current'), work.branch);
  assert.ok(existsSync(join(tree, '.factory', 'steps', 'spec', 'RULES.md')));
  assert.equal(work.step, 'spec');
  assert.equal(work.error, null);

  const thread = s.host.context.store.thread(work.threadId!);
  assert.equal(thread?.factoryWorkId, work.id);
  assert.equal(factoryOf(s.host.context).isFactoryThread(work.threadId!), true);

  // The goal is the only user message; the procedure is in the system prompt.
  assert.deepEqual(s.turns, [
    {threadId: work.threadId, text: 'Saving an empty title keeps the old one'},
  ]);

  const tools = factoryOf(s.host.context).tools(work.threadId!);
  assert.ok(tools?.tools.factory_step);
  assert.deepEqual(
    tools?.sections?.map(x => x.slot),
    ['factory'],
  );

  await s.close();
});

test('each step is refused until its proof holds, and the spec and merge wait for the user', async () => {
  const s = await setUp({model: true});
  const {work, tree, finish, write, shown, factory} = await started(s);
  const thread = work.threadId!;
  const subagent = subagents(s, thread);

  // Spec: spec.md and at least one check.
  assert.match(
    (await finish({step: 'spec', summary: 's', checks: [{text: 'x'}]})).message,
    /Write the spec/,
  );

  write('spec.md', '# Keep the old title\n');
  assert.match(
    (await finish({step: 'spec', summary: 's'})).message,
    /"Done when" checks/,
  );

  const check = 'Saving "" keeps "Draft"';
  assert.match(
    (
      await finish({
        step: 'spec',
        summary: 'Spec written',
        checks: [{text: check}],
      })
    ).message,
    /Give plan/,
  );

  // A plan may only load skills that exist; missing ones go under write.
  assert.match(
    (
      await finish({
        step: 'spec',
        summary: 'Spec written',
        checks: [{text: check}],
        plan: [{step: 'repro', skills: ['no-such-skill'], write: []}],
      })
    ).message,
    /no-such-skill/,
  );

  assert.equal(
    (
      await finish({
        step: 'spec',
        summary: 'Spec written',
        checks: [{text: check}],
        plan: [{step: 'repro', skills: [], write: ['empty-title-repro']}],
      })
    ).ok,
    true,
  );

  assert.deepEqual((await shown()).plan, [
    {step: 'repro', skills: [], write: ['empty-title-repro']},
  ]);

  assert.equal((await shown()).state, 'needs-you');
  assert.equal((await shown()).askKind, 'spec');
  assert.match(
    (await finish({step: 'repro', summary: 'r'})).message,
    /waits for the user/,
  );

  // Approving it from the page starts Repro in a turn of its own.
  await s.client.invoke('answerFactoryWork', work.id, {approve: true});
  assert.equal((await shown()).step, 'repro');
  assert.match(s.turns.at(-1)!.text, /approved the spec/);

  // Repro: the proof has to show the problem failing.
  write('proof/red.log', 'all good\n');
  assert.match(
    (await finish({step: 'repro', summary: 'r', proof: ['proof/red.log']}))
      .message,
    /None of the proof shows the problem/,
  );

  assert.match(
    (await finish({step: 'repro', summary: 'r', proof: ['../../../app.ts']}))
      .message,
    /outside the work folder/,
  );

  write('proof/red.log', 'title.test.ts\n  ✗ keeps the old title\n1 failed\n');
  assert.equal(
    (await finish({step: 'repro', summary: 'Red', proof: ['proof/red.log']}))
      .ok,
    true,
  );

  // The next step starts in a turn of its own, not in this one.
  assert.match(
    (await finish({step: 'build', summary: 'b'})).message,
    /turn of its own/,
  );

  factory.onTurnFinished(thread);
  await new Promise(r => setTimeout(r, 20));
  assert.equal((await shown()).step, 'build');

  // Build: something outside .factory/ has to change.
  assert.match(
    (await finish({step: 'build', summary: 'b'})).message,
    /Nothing changed/,
  );

  writeFileSync(join(tree, 'app.ts'), 'export const a = 2;\n');
  assert.equal((await finish({step: 'build', summary: 'Fixed'})).ok, true);
  factory.onTurnFinished(thread);
  await new Promise(r => setTimeout(r, 20));

  // Prove: every check needs a proof file that's there.
  assert.match(
    (await finish({step: 'prove', summary: 'p', checks: [{text: check}]}))
      .message,
    /have no proof/,
  );

  assert.match(
    (
      await finish({
        step: 'prove',
        summary: 'p',
        checks: [{text: check, proof: 'proof/green.log'}],
      })
    ).message,
    /isn't in/,
  );

  write('proof/green.log', '1 passed\n');
  assert.match(
    (
      await finish({
        step: 'prove',
        summary: 'Green',
        checks: [{text: check, proof: 'proof/green.log'}],
      })
    ).message,
    /proof\/summary\.md/,
  );

  write(
    'proof/summary.md',
    '# Summary\n- Typecheck: passes\n- Lint: passes\n- Tests: 1 passed (proof/green.log)\n## Performance\n- 300 threads, 2000 files: 40 ms p50, main was 45 ms\n',
  );

  assert.equal(
    (
      await finish({
        step: 'prove',
        summary: 'Green',
        checks: [{text: check, proof: 'proof/green.log'}],
      })
    ).ok,
    true,
  );

  assert.deepEqual((await shown()).checks, [
    {text: check, proof: 'proof/green.log'},
  ]);

  factory.onTurnFinished(thread);
  await new Promise(r => setTimeout(r, 20));

  // Review and Verify: only after a fresh subagent ran in the step.
  write('proof/review.md', 'Looks right.\n');
  const reviewed =
    '## Design\nReference: app.ts\n- [x] Matches\n## Code\n- [x] Small\n';

  assert.match(
    (await finish({step: 'review', summary: 'r', proof: ['proof/review.md']}))
      .message,
    /fresh subagent/,
  );

  subagent();
  assert.match(
    (await finish({step: 'review', summary: 'OK', proof: ['proof/review.md']}))
      .message,
    /## Design/,
  );

  write('proof/review.md', `${reviewed}- [ ] Rename it\n`);
  assert.match(
    (await finish({step: 'review', summary: 'OK', proof: ['proof/review.md']}))
      .message,
    /still open/,
  );

  write('proof/review.md', reviewed);
  assert.equal(
    (await finish({step: 'review', summary: 'OK', proof: ['proof/review.md']}))
      .ok,
    true,
  );

  factory.onTurnFinished(thread);
  await new Promise(r => setTimeout(r, 20));

  write('proof/verify.md', 'Agreed.\n');
  // Review's subagent doesn't count for Verify, and neither does one that can only read.
  assert.match(
    (await finish({step: 'verify', summary: 'v', proof: ['proof/verify.md']}))
      .message,
    /fresh runner subagent/,
  );

  subagent();
  assert.match(
    (await finish({step: 'verify', summary: 'v', proof: ['proof/verify.md']}))
      .message,
    /runner subagent/,
  );

  subagent('runner');
  assert.match(
    (await finish({step: 'verify', summary: 'v', proof: ['proof/verify.md']}))
      .message,
    /verdict/,
  );

  assert.equal(
    (
      await finish({
        step: 'verify',
        summary: 'Agreed',
        proof: ['proof/verify.md'],
        verdict: 'agree',
      })
    ).ok,
    true,
  );

  factory.onTurnFinished(thread);
  await new Promise(r => setTimeout(r, 20));

  // PR: everything committed first, then the merge waits for the user.
  assert.match(
    (await finish({step: 'pr', summary: 'p', pr: 'https://github.test/pr/1'}))
      .message,
    /Commit everything/,
  );

  git(tree, 'add', '-A');
  git(tree, 'commit', '-q', '-m', 'fix');
  assert.equal(
    (
      await finish({
        step: 'pr',
        summary: 'Opened',
        pr: 'https://github.test/pr/1',
      })
    ).ok,
    true,
  );

  const waiting = await shown();
  assert.equal(waiting.askKind, 'merge');
  assert.equal(waiting.pr, 'https://github.test/pr/1');

  // Every accepted step is in log.md, committed on the branch.
  const log = readFileSync(
    join(tree, '.factory', 'work', work.slug, 'log.md'),
    'utf8',
  );

  for (const step of [
    'Spec',
    'Repro',
    'Build',
    'Prove',
    'Review',
    'Verify',
    'PR',
  ])
    assert.match(log, new RegExp(step));
  assert.match(git(tree, 'log', '--format=%s'), /factory\(.*\)/);
  // Refusals are mistakes, kept in the piece's own folder.
  assert.match(
    readFileSync(
      join(tree, '.factory', 'work', work.slug, 'mistakes.md'),
      'utf8',
    ),
    /The host refused Repro/,
  );

  await s.close();
});

test('a skill belongs to the step that wrote it, and a later step loading it is recorded as borrowed', async () => {
  const s = await setUp({model: true});
  const {work, tree, write, finish, shown, factory} = await started(s);
  const thread = work.threadId!;
  const reg = s.host.context.threads;
  const real = reg.peekEvents.bind(reg);
  const extra: unknown[] = [];
  mock.method(reg, 'peekEvents', (id: string) =>
    id === thread ? [...real(id), ...extra] : real(id),
  );

  let n = 0;

  const call = (tool: string, input: object) => {
    const callId = `c${n++}`;
    extra.push(
      {type: 'tool.started', callId, tool, input},
      {type: 'tool.finished', callId, ok: true},
    );
  };

  write('spec.md', '# x\n');
  await finish({
    step: 'spec',
    summary: 's',
    checks: [{text: 'a'}],
    plan: [
      {step: 'repro', skills: [], write: ['title-repro']},
      {step: 'build', skills: [], write: []},
    ],
  });

  await s.client.invoke('answerFactoryWork', work.id, {approve: true});

  // Repro writes the skill it was planned to write, and uses it.
  call(WRITE_SKILL, {action: 'create', name: 'title-repro'});
  call(LOAD_SKILL, {name: 'title-repro'});
  write('proof/red.log', '1 failed\n');
  assert.equal(
    (await finish({step: 'repro', summary: 'Red', proof: ['proof/red.log']}))
      .ok,
    true,
  );

  factory.onTurnFinished(thread);
  await new Promise(r => setTimeout(r, 20));

  // Build reaches for Repro's skill.
  call(LOAD_SKILL, {name: 'title-repro'});
  writeFileSync(join(tree, 'app.ts'), 'export const a = 2;\n');
  assert.equal((await finish({step: 'build', summary: 'Fixed'})).ok, true);

  const {history} = await shown();
  assert.deepEqual(history.find(h => h.step === 'repro')?.skills, [
    {name: 'title-repro', version: 0, changed: true},
  ]);

  assert.deepEqual(history.find(h => h.step === 'build')?.skills, [
    {name: 'title-repro', version: 0, from: 'repro'},
  ]);

  await s.close();
});

test('sending a spec back keeps it on Spec with the note', async () => {
  const s = await setUp({model: true});
  const {work, write, finish, shown} = await started(s);
  // A turn the stub "started" is running until the step finishes.
  const reg = s.host.context.threads;
  const status = reg.status.bind(reg);
  let live = false;
  mock.method(reg, 'status', (id: string) =>
    id === work.threadId && live ? 'running' : status(id),
  );

  write('spec.md', '# x\n');
  await finish({
    step: 'spec',
    summary: 's',
    checks: [{text: 'a'}],
    plan: [],
  });

  await s.client.invoke('answerFactoryWork', work.id, {
    approve: false,
    note: 'Cover the API too',
  });

  live = true;
  const back = await shown();
  assert.equal(back.step, 'spec');
  assert.equal(back.state, 'running');
  assert.match(
    s.turns.at(-1)!.text,
    /sent the spec back[\s\S]*Cover the API too/,
  );

  await assert.rejects(
    s.client.invoke('answerFactoryWork', work.id, {approve: true}),
    /isn't waiting on you/,
  );

  await s.close();
});

test("Factory threads get Factory's memory from the main checkout, where merged lessons land", async () => {
  const s = await setUp({model: true});
  const {work} = await started(s);
  writeFileSync(
    join(s.repo, '.factory', 'memory.md'),
    '# Memory\n\n- Run the e2e suite with --headed.\n',
  );

  const context = await factoryOf(s.host.context).context(work.threadId!);
  assert.match(context, /--headed/);
  assert.match(context, /You are on step 1 of 8, Spec/);

  await s.close();
});

test('removing work deletes its thread, worktree and branch', async () => {
  const s = await setUp({model: true});
  const {work, tree} = await started(s);

  await s.client.invoke('removeFactoryWork', work.id);

  assert.equal(s.host.context.store.thread(work.threadId!), undefined);
  assert.equal(existsSync(tree), false);
  assert.equal(git(s.repo, 'branch', '--list', work.branch), '');
  assert.deepEqual((await s.client.invoke('listFactory')).work, []);

  await s.close();
});

test('a tool finishing in a Factory thread refreshes the page once, so proof it writes mid-turn shows up', async () => {
  const s = await setUp({model: true});
  const {work, factory} = await started(s);
  const t = mock.timers;
  t.enable({apis: ['setTimeout']});
  let pushes = 0;
  const off = s.host.events.subscribe(name => {
    if (name === 'factoryChanged') pushes++;
  });

  const done = {type: 'tool.finished'} as never;
  factory.onThreadEvent(work.threadId!, done);
  factory.onThreadEvent(work.threadId!, done);
  factory.onThreadEvent('not-factory', done);
  assert.equal(pushes, 0);
  t.tick(1_000);
  assert.equal(pushes, 1);

  off();
  t.reset();
  await s.close();
});

test('proof files are read only from inside the work folder', async () => {
  const s = await setUp({model: true});
  const {work, write} = await started(s);
  write('proof/red.log', '1 failed\n');

  assert.equal(
    (await s.client.invoke('factoryFile', work.id, 'proof/red.log')).text,
    '1 failed\n',
  );

  await assert.rejects(
    s.client.invoke('factoryFile', work.id, '../../../app.ts'),
    /outside the work/,
  );

  await s.close();
});
