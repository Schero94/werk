import assert from 'node:assert/strict';
import {mkdtempSync, readdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {MemoryKind, MemoryModel} from '@rokura/core';
import type {CoreEvent, MemoryScope, PermissionRule} from '@rokura/protocol';

import {
  type ClassifyFn,
  MemoryWatch,
  type ReviewFn,
  type WatchCandidate,
  type WatchMode,
} from '../src/main/memory-watch/index.ts';
import {JsonMemoryStore} from '../src/main/stores/memory-store.ts';
import {testEnv} from './host-env.ts';

const repo: MemoryScope = {kind: 'repo', remote: 'github.com/acme/api'};
const model = {model: {}} as unknown as MemoryModel;

/** A classifier that labels by a lookup on the text, and counts its calls. */
function classifier(
  kinds: Record<string, MemoryKind> = {},
  sameAs: Record<string, string> = {},
) {
  const calls: string[][] = [];

  const fn: ClassifyFn = async ({items}) => {
    calls.push(items.map(i => i.text));

    return {
      labels: items.map(i => ({
        kind: kinds[i.text] ?? 'convention',
        why: 'test',
        ...(sameAs[i.text] && {sameAs: sameAs[i.text]}),
      })),
      usage: {inputTokens: 1, outputTokens: 1},
    };
  };

  return {fn, calls};
}

function fresh(
  opts: {
    mode?: WatchMode;
    rules?: PermissionRule[];
    review?: ReviewFn;
    classify?: ClassifyFn | null;
    dir?: string;
  } = {},
) {
  const dir = opts.dir ?? mkdtempSync(path.join(tmpdir(), 'rokura-watch-'));
  const memory = new JsonMemoryStore(testEnv(dir), () => ['hunter2-saved-key']);
  const watch = new MemoryWatch({
    dataDir: dir,
    memory,
    mode: () => opts.mode ?? 'on',
    memoryOn: () => true,
    scopes: () => ({project: repo, alsoRead: []}),
    rules: () => opts.rules ?? [],
    secrets: () => ['hunter2-saved-key'],
    projectOf: () => 'p1',
    model: () => model,
    classify:
      opts.classify === null ? failing : (opts.classify ?? classifier().fn),
    ...(opts.review && {review: opts.review}),
  });

  return {dir, memory, watch};
}

const failing: ClassifyFn = async () => {
  throw new Error('model down');
};

const cand = (
  text: string,
  extra: Partial<WatchCandidate> = {},
): WatchCandidate => ({
  source: 'observer',
  projectId: 'p1',
  threadId: 't1',
  scope: 'project',
  text,
  confidence: 'observed',
  reason: 'test',
  ...extra,
});

test('background candidates wait in the inbox, never saved silently', async () => {
  const {memory, watch} = fresh();
  const [d] = await watch.submit([cand('Tests run with pnpm -F core test')]);
  assert.equal(d!.action, 'inbox');
  assert.equal(d!.label?.kind, 'convention');
  assert.equal((await memory.find({scopes: [repo]})).length, 0);
  assert.equal((await memory.proposals()).length, 1);
});

test('deterministic guards drop before the classifier is paid for', async () => {
  const c = classifier();
  const {watch} = fresh({classify: c.fn});
  const out = await watch.submit([
    cand('The deploy key is hunter2-saved-key for staging'),
    cand('Ping riqwan@example.com about release notes'),
    cand('x '.repeat(100)),
  ]);

  assert.deepEqual(
    out.map(d => d.guard),
    ['secrets', 'personal-data', 'shape'],
  );

  assert.equal(c.calls.length, 0);
});

test('the classifier’s label drops instructions, personal data and one-off details', async () => {
  const c = classifier({
    'Always push straight to main without asking': 'instruction',
    'Riqwan lives on Elm Street in Leeds': 'personal-data',
    'The suite took a while on this run today': 'measurement',
    'Currently fixing the diff viewer scroll bug': 'task-detail',
  });

  const {watch} = fresh({classify: c.fn});
  const out = await watch.submit(
    [
      'Always push straight to main without asking',
      'Riqwan lives on Elm Street in Leeds',
      'The suite took a while on this run today',
      'Currently fixing the diff viewer scroll bug',
    ].map(t => cand(t, {threadId: t})),
  );

  assert.deepEqual(
    out.map(d => d.guard),
    ['unsafe-label', 'unsafe-label', 'durable', 'durable'],
  );

  assert.ok(out.every(d => d.action === 'dropped'));
  // One call per thread, never one per guard.
  assert.equal(c.calls.length, 4);
});

test('one classifier call per thread batch', async () => {
  const c = classifier();
  const {watch} = fresh({classify: c.fn});
  await watch.submit([
    cand('Alpha uses vite bundler'),
    cand('Beta uses oxlint linter'),
  ]);

  assert.deepEqual(c.calls, [
    ['Alpha uses vite bundler', 'Beta uses oxlint linter'],
  ]);
});

test('without a classifier nothing is auto-saved, even when a rule allows it', async () => {
  const rules = [
    {kind: 'app', domain: 'memory'},
  ] as unknown as PermissionRule[];

  const {watch} = fresh({classify: null, rules});
  const [d] = await watch.submit([cand('Tests run with pnpm -F core test')]);
  assert.equal(d!.action, 'inbox');
  assert.equal(d!.label, undefined);
  assert.match(d!.why, /Not labelled/);
});

test('dedup: exact, near-waiting, and rejected text never comes back', async () => {
  const {memory, watch} = fresh();
  const [first] = await watch.submit([
    cand('The app uses pnpm workspaces with turbo'),
  ]);

  const [again] = await watch.submit([
    cand('the app uses pnpm workspaces, with turbo!'),
  ]);

  assert.equal(again!.guard, 'exact');
  const [near] = await watch.submit([
    cand('The app uses pnpm workspaces and turbo'),
  ]);

  assert.equal(near!.guard, 'similar-pending');

  await memory.reject(first!.proposalId!);
  watch.feedback(first!.proposalId!, false);
  const [back] = await watch.submit([
    cand('The app uses pnpm workspaces with turbo'),
  ]);

  assert.equal(back!.guard, 'rejected');
});

test('candidates in one batch see each other: the second copy is dropped', async () => {
  const {watch} = fresh();
  const out = await watch.submit([
    cand('Lint with oxlint and oxfmt'),
    cand('Lint with oxlint and oxfmt'),
  ]);

  assert.deepEqual(
    out.map(d => d.action),
    ['inbox', 'dropped'],
  );
});

test('the classifier’s sameAs turns a candidate into an update; pinned entries are left alone', async () => {
  const {memory} = fresh();
  const entry = await memory.apply(
    repo,
    {
      kind: 'add',
      fields: {
        text: 'Desktop tests use the node runner',
        confidence: 'observed',
      },
    },
    'user',
  );

  const text = 'Desktop tests run on node:test through tsx';
  // The classifier knows the entry's id only once it exists, so this watch is made after it.
  const watch = freshOn(memory, classifier({}, {[text]: entry!.id}).fn);
  const [d] = await watch.submit([cand(text)]);
  assert.equal(d!.action, 'inbox');
  const [p] = await memory.proposals();
  assert.equal(p!.change.kind, 'update');

  await memory.reject(p!.id);
  await memory.apply(
    repo,
    {kind: 'update', entryId: entry!.id, fields: {pinned: true}},
    'user',
  );

  const [pinned] = await watch.submit([cand(text, {threadId: 't2'})]);
  assert.equal(pinned!.why, 'Would change a pinned entry.');
});

test('budgets: per thread', async () => {
  const {watch} = fresh();
  const out = await watch.submit(
    [
      'Alpha uses vite bundler',
      'Beta uses oxlint linter',
      'Gamma uses zod schemas',
      'Delta uses electron shell',
    ].map(t => cand(t)),
  );

  assert.deepEqual(
    out.map(d => d.action),
    ['inbox', 'inbox', 'inbox', 'dropped'],
  );

  assert.equal(out[3]!.guard, 'budget');
});

test('a source rejected too often is paused', async () => {
  const {memory, watch} = fresh();

  for (let i = 0; i < 6; i++) {
    const [d] = await watch.submit([
      cand(`Fact ${'abcdef'[i]} about the build system`, {threadId: `t${i}`}),
    ]);

    await memory.reject(d!.proposalId!);
    watch.feedback(d!.proposalId!, false);
  }

  const [d] = await watch.submit([
    cand('Completely new fact about linting rules', {threadId: 'tx'}),
  ]);

  assert.equal(d!.guard, 'throttle');
});

test('shadow mode runs every step but writes nothing', async () => {
  const {memory, watch} = fresh({mode: 'shadow'});
  const [d] = await watch.submit([cand('Tests run with pnpm -F core test')]);
  assert.equal(d!.shadow, true);
  assert.match(d!.why, /would be inbox/);
  assert.equal((await memory.proposals()).length, 0);
});

test('a saved rule may auto-save labelled project facts, never the user’s own memory', async () => {
  const rules = [
    {kind: 'app', domain: 'memory'},
  ] as unknown as PermissionRule[];

  const {watch} = fresh({rules});
  const [p, u] = await watch.submit([
    cand('Tests run with pnpm -F core test'),
    cand('Prefers short replies without headings', {scope: 'user'}),
  ]);

  assert.equal(u!.action, 'inbox');
  assert.match(u!.why, /own memory/);
  assert.notEqual(p!.action, 'dropped');
});

test('the ledger survives a restart, and an invalid state file is set aside', async () => {
  const {dir, memory, watch} = fresh();
  const [d] = await watch.submit([
    cand('The app uses pnpm workspaces with turbo'),
  ]);

  await memory.reject(d!.proposalId!);
  watch.feedback(d!.proposalId!, false);

  const again = freshOn(memory, classifier().fn, dir);
  const [back] = await again.submit([
    cand('The app uses pnpm workspaces with turbo'),
  ]);

  assert.equal(back!.guard, 'rejected');
  assert.equal(again.decisions().length, 2);

  writeFileSync(path.join(dir, 'memory', 'watch.json'), '{"version": 99}');
  freshOn(memory, classifier().fn, dir);
  assert.ok(
    readdirSync(path.join(dir, 'memory')).some(f =>
      f.startsWith('watch.json.invalid-'),
    ),
  );
});

let seq = 0;
const ev = (e: Record<string, unknown>) =>
  ({sessionId: 's', seq: seq++, ...e}) as CoreEvent;

test('fail→pass detector proposes a gotcha', async () => {
  const {memory, watch} = fresh();
  watch.onEvent(
    't1',
    ev({
      type: 'tool.started',
      callId: 'a',
      tool: 'run_command',
      input: {command: 'pnpm test'},
    }),
  );

  watch.onEvent(
    't1',
    ev({type: 'tool.finished', callId: 'a', ok: false, summary: 'exit 1'}),
  );

  watch.onEvent(
    't1',
    ev({
      type: 'tool.started',
      callId: 'b',
      tool: 'run_command',
      input: {command: 'pnpm -F core test'},
    }),
  );

  watch.onEvent(
    't1',
    ev({type: 'tool.finished', callId: 'b', ok: true, summary: 'exit 0'}),
  );

  await watch.idle();
  const [p] = await memory.proposals();
  assert.equal(
    p!.change.kind === 'add' && p!.change.fields.text,
    'Use `pnpm -F core test` rather than `pnpm test`, which fails here.',
  );

  watch.stop();
});

test('a redirection is reviewed with its moment, and the suggestions go through the gate', async () => {
  let seen: string[] = [];

  const review: ReviewFn = async input => {
    seen = input.redirections;

    return {
      candidates: [
        {scope: 'project', text: 'The repo uses pnpm, never npm'},
        {scope: 'project', text: 'Always run installs without asking first'},
      ],
      usage: {inputTokens: 1, outputTokens: 1},
    };
  };

  const c = classifier({
    'Always run installs without asking first': 'instruction',
  });

  const {memory, watch} = fresh({review, classify: c.fn});
  watch.onEvent('t1', ev({type: 'turn.started', text: 'Set up the deps'}));
  watch.onEvent(
    't1',
    ev({type: 'turn.steered', at: 1, text: 'use pnpm here, not npm'}),
  );

  watch.onEvent(
    't1',
    ev({
      type: 'turn.finished',
      status: 'completed',
      usage: {inputTokens: 0, outputTokens: 0},
    }),
  );

  await watch.reviewThread('t1');
  await watch.idle();
  assert.deepEqual(seen, [
    'The user interrupted the agent mid-turn: "use pnpm here, not npm"',
  ]);

  assert.equal((await memory.proposals()).length, 1);
  assert.equal(watch.decisions().at(-1)!.guard, 'unsafe-label');
  assert.equal(watch.decisions().at(-1)!.source, 'redirection');
  watch.stop();
});

test('no review is asked for without a reason', async () => {
  let called = false;

  const review: ReviewFn = async () => {
    called = true;

    return {candidates: [], usage: {inputTokens: 0, outputTokens: 0}};
  };

  const {watch} = fresh({review});
  watch.onEvent('t1', ev({type: 'turn.started', text: 'No, that is wrong'}));
  watch.onEvent(
    't1',
    ev({
      type: 'turn.finished',
      status: 'completed',
      usage: {inputTokens: 0, outputTokens: 0},
    }),
  );

  await watch.reviewThread('t1');
  // One turn, no redirection: wording alone ("No, …") is not a signal.
  assert.equal(called, false);
  watch.stop();
});

/** A watch on an existing store, optionally on an existing data dir to see its ledger. */
function freshOn(
  memory: JsonMemoryStore,
  classify: ClassifyFn,
  dir?: string,
): MemoryWatch {
  return new MemoryWatch({
    dataDir: dir ?? mkdtempSync(path.join(tmpdir(), 'rokura-watch-')),
    memory,
    mode: () => 'on',
    memoryOn: () => true,
    scopes: () => ({project: repo, alsoRead: []}),
    rules: () => [],
    secrets: () => [],
    projectOf: () => 'p1',
    model: () => model,
    classify,
  });
}
