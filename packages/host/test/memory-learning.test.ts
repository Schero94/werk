import assert from 'node:assert/strict';
import {mkdirSync, mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {MemoryKind, MemoryModel} from '@n8n-loop/core';
import type {MemoryEntry, MemoryScope} from '@n8n-loop/protocol';

import {importLegacyMemory} from '../src/memory-import.ts';
import {strengthOf} from '../src/memory-watch/evidence.ts';
import {
  type ClassifyFn,
  MemoryWatch,
  ready,
  type WatchCandidate,
} from '../src/memory-watch/index.ts';
import {WATCH_LIMITS} from '../src/memory-watch/limits.ts';
import {JsonMemoryStore} from '../src/stores/memory-store.ts';
import {testEnv} from './host-env.ts';

const repo: MemoryScope = {kind: 'repo', remote: 'github.com/acme/api'};
const user: MemoryScope = {kind: 'user'};
const model = {model: {}} as unknown as MemoryModel;

/**
 * A classifier that labels by a lookup on the text and counts its calls; `same` names, by text, the wording a
 * statement restates, found among what it is shown of memory and signals.
 */
function classifier(
  kinds: Record<string, MemoryKind> = {},
  same: Record<string, string> = {},
  cues: Record<string, string[]> = {},
) {
  const calls: string[][] = [];

  const fn: ClassifyFn = async ({items, memory}) => {
    calls.push(items.map(i => i.text));

    return {
      labels: items.map(i => {
        const sameAs = memory.find(m => m.text === same[i.text])?.id;

        return {
          kind: kinds[i.text] ?? 'convention',
          about: i.scope,
          why: 'test',
          ...(sameAs && {sameAs}),
          ...(cues[i.text] && {cues: cues[i.text]}),
        };
      }),
      usage: {inputTokens: 1, outputTokens: 1},
    };
  };

  return {fn, calls};
}

function fresh(
  opts: {classify?: ClassifyFn; savesFreely?: boolean; now?: () => number} = {},
) {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-learning-'));
  const memory = new JsonMemoryStore(testEnv(dir));
  const watch = new MemoryWatch({
    dataDir: dir,
    memory,
    mode: () => 'on',
    memoryOn: () => true,
    scopes: () => ({project: repo, alsoRead: []}),
    rules: () => [],
    secrets: () => [],
    projectOf: () => 'p1',
    agentSavesFreely: () => opts.savesFreely ?? true,
    model: () => model,
    classify: opts.classify ?? classifier().fn,
    ...(opts.now && {now: opts.now}),
  });

  return {dir, memory, watch};
}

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

/** A habit the user showed without stating it, as the Observer suggests it. */
const habit = (text: string, threadId: string) =>
  cand(text, {scope: 'user', confidence: 'inferred', threadId});

test('ready: what is known is kept on first sight; a guess, or where code lives, waits for a second conversation', () => {
  const observed = {source: 'observer', confidence: 'observed'} as const;
  const guessed = {source: 'observer', confidence: 'inferred'} as const;
  assert.equal(ready(observed, 'convention', 1), true);
  assert.equal(ready(observed, 'structure', 1), false);
  assert.equal(ready(guessed, 'preference', 1), false);
  assert.equal(ready(guessed, 'gotcha', 1), true);
  assert.equal(
    ready({...guessed, source: 'redirection'}, 'convention', 1),
    true,
  );

  assert.equal(
    ready({...observed, from: 'user'}, 'structure', 1),
    true,
    'the user said it',
  );

  assert.equal(ready(guessed, 'preference', WATCH_LIMITS.repeatThreads), true);
  assert.equal(
    ready(guessed, undefined, 1),
    true,
    'unlabelled goes to the user',
  );
});

test('a habit the user shows becomes memory once a second conversation shows it, marked inferred', async () => {
  const text = 'Prefers working previews over diagrams';
  const c = classifier({[text]: 'preference'});
  const {memory, watch} = fresh({classify: c.fn});

  const [first] = await watch.submit([habit(text, 't1')]);
  assert.equal(first!.action, 'noted');
  assert.match(first!.why, /Seen in 1 conversation/);
  assert.equal((await memory.find({scopes: [user]})).length, 0);
  assert.equal((await memory.proposals()).length, 0);

  // Again in the same conversation: still one conversation, and the classifier isn't asked twice.
  const [same] = await watch.submit([habit(text, 't1')]);
  assert.equal(same!.action, 'noted');
  assert.equal(c.calls.length, 1);

  const [second] = await watch.submit([habit(text, 't2')]);
  assert.equal(second!.action, 'saved');
  assert.match(second!.why, /Shown in 2 conversations/);
  const [entry] = await memory.find({scopes: [user]});
  assert.equal(entry!.text, text);
  assert.equal(entry!.confidence, 'inferred');
  assert.match(entry!.evidence!.note!, /Seen in 2 conversations/);
  assert.equal(watch.seen()[entry!.id], 2);
  assert.equal(watch.signals().length, 0);
});

test('with ask-first on, a habit shown twice waits in the inbox, and approving it keeps what was seen', async () => {
  const text = 'Prefers working previews over diagrams';
  const {memory, watch} = fresh({
    classify: classifier({[text]: 'preference'}).fn,
    savesFreely: false,
  });

  await watch.submit([habit(text, 't1')]);
  const [d] = await watch.submit([habit(text, 't2')]);
  assert.equal(d!.action, 'inbox');
  const entry = await memory.approve(d!.proposalId!, 'user');
  watch.feedback(d!.proposalId!, true, entry!.id);
  assert.equal(watch.seen()[entry!.id], 2);
});

test('a rewording in another conversation is the same signal when the classifier says so', async () => {
  const a = 'Prefers simple single-screen flows';
  const b = 'Wants easy interfaces over multi-step wizards';
  const {memory, watch} = fresh({
    classify: classifier({[a]: 'preference', [b]: 'preference'}, {[b]: a}).fn,
  });

  await watch.submit([habit(a, 't1')]);
  const [d] = await watch.submit([habit(b, 't2')]);
  assert.equal(d!.action, 'saved');
  // The latest wording is the one kept.
  assert.equal((await memory.find({scopes: [user]}))[0]!.text, b);
  assert.equal(watch.signals().length, 0);
});

test('where code lives waits for a second conversation; a gotcha does not', async () => {
  const where = 'Preview components live under the previews folder';
  const gotcha = 'Building the DMG must run outside the sandbox';
  const {memory, watch} = fresh({
    classify: classifier({[where]: 'structure', [gotcha]: 'gotcha'}).fn,
  });

  const out = await watch.submit([
    cand(where),
    cand(gotcha, {confidence: 'inferred'}),
  ]);

  assert.deepEqual(
    out.map(d => d.action),
    ['noted', 'saved'],
  );

  const [again] = await watch.submit([cand(where, {threadId: 't2'})]);
  assert.equal(again!.action, 'saved');
  assert.equal((await memory.find({scopes: [repo]})).length, 2);
});

test('the budget takes the best known first, and never holds back what the user said', async () => {
  const {watch} = fresh({savesFreely: false});
  const filler = ['Alpha uses vite', 'Beta uses oxlint', 'Gamma uses zod'];
  const said = 'Always leave changes uncommitted for review';
  const out = await watch.submit([
    ...filler.map(t => cand(`${t} everywhere`)),
    cand('Delta uses electron shell'),
    cand(said, {scope: 'user', from: 'user'}),
  ]);

  // The user's words went first and aren't counted against the thread's share of guesses.
  assert.equal(out[4]!.action, 'inbox');
  assert.deepEqual(
    out.slice(0, 4).map(d => d.guard),
    ['policy', 'policy', 'budget', 'budget'],
  );
});

test('a verdict that something is not worth keeping is remembered, not asked for again', async () => {
  const text = 'The suite took twelve seconds on this run';
  const c = classifier({[text]: 'measurement'});
  const {watch} = fresh({classify: c.fn});
  const [first] = await watch.submit([cand(text)]);
  const [second] = await watch.submit([cand(text, {threadId: 't2'})]);
  assert.equal(first!.guard, 'durable');
  assert.equal(second!.action, 'dropped');
  assert.equal(second!.guard, 'evidence');
  assert.equal(c.calls.length, 1);
});

test('the classifier’s cues are kept on the entry, for recall', async () => {
  const text = 'Only commit staged changes';
  const {memory, watch} = fresh({
    classify: classifier({}, {}, {[text]: ['commit', 'git', 'stage']}).fn,
  });

  await watch.submit([cand(text)]);
  const [entry] = await memory.find({scopes: [repo]});
  assert.deepEqual(entry!.cues, ['commit', 'git', 'stage']);
});

test('an entry the user removes by hand is not learned again', async () => {
  const text = 'Tests run with pnpm -F core test';
  const {memory, watch} = fresh();
  await watch.submit([cand(text)]);
  const [entry] = await memory.find({scopes: [repo]});
  await memory.apply(repo, {kind: 'remove', entryId: entry!.id}, 'user');
  watch.removedByUser(entry!);

  const [d] = await watch.submit([cand(text, {threadId: 't2'})]);
  assert.equal(d!.guard, 'rejected');
  assert.equal(watch.seen()[entry!.id], undefined);
});

test('strength grows with the conversations that showed an entry and with recall, and fades when untouched', async () => {
  const now = 1_800_000_000_000;
  const once = {threads: ['a'], recalled: 0, lastAt: now};
  const often = {threads: ['a', 'b', 'c'], recalled: 4, lastAt: now};
  assert.equal(strengthOf(undefined, now), 1);
  assert.ok(strengthOf(often, now) > strengthOf(once, now));
  assert.ok(
    strengthOf(often, now + 2 * WATCH_LIMITS.fadeMs) < strengthOf(often, now),
  );

  const {memory, watch} = fresh();
  await watch.submit([cand('Tests run with pnpm -F core test')]);
  const [entry] = await memory.find({scopes: [repo]});
  const before = watch.strengths()[entry!.id]!;
  watch.recalled([entry!.id]);
  assert.ok(watch.strengths()[entry!.id]! > before);
});

test('a thread’s share of the budget is a day’s, so a long thread keeps learning', async () => {
  let now = Date.UTC(2026, 10, 13, 12);
  const {watch} = fresh({now: () => now, savesFreely: false});
  const texts = ['Alpha uses vite', 'Beta uses oxlint', 'Gamma uses zod'];
  await watch.submit(texts.map(t => cand(`${t} everywhere`)));
  const [held] = await watch.submit([cand('Delta uses electron shell')]);
  assert.equal(held!.action, 'noted');

  now += 24 * 60 * 60_000;
  const [next] = await watch.submit([cand('Delta uses electron shell')]);
  assert.equal(next!.action, 'inbox');
});

// Taking in an earlier data folder

const entry = (id: string, scope: MemoryScope, text: string): MemoryEntry => ({
  id,
  scope,
  text,
  topic: 'general',
  confidence: 'observed',
  source: 'thread:old',
  origin: 'agent',
  status: 'active',
  createdAt: 1_790_000_000_000,
  updatedAt: 1_790_000_000_000,
  version: 1,
});

test('memory an earlier data folder left behind is taken in once, following a renamed repository', async () => {
  const legacyDir = mkdtempSync(path.join(tmpdir(), 'rokura-legacy-'));
  const oldRepo: MemoryScope = {kind: 'repo', remote: 'github.com/acme/old'};
  mkdirSync(path.join(legacyDir, 'memory'));
  writeFileSync(
    path.join(legacyDir, 'memory', 'memory.json'),
    JSON.stringify({
      version: 2,
      entries: [
        entry('m_1', user, 'Dislikes bordered tables'),
        entry('m_2', oldRepo, 'Tests run through turbo'),
        entry('m_3', user, 'Only commit staged changes!'),
        {id: 'm_4', text: 'no scope, not an entry'},
      ],
      proposals: [],
    }),
  );

  writeFileSync(
    path.join(legacyDir, 'memory', 'watch.json'),
    JSON.stringify({tombstones: ['user likes long replies']}),
  );

  writeFileSync(
    path.join(legacyDir, 'workspace.json'),
    JSON.stringify({
      projects: [
        {sources: [{path: '/code/api', repo: {remote: 'github.com/acme/old'}}]},
      ],
    }),
  );

  const {dir, memory, watch} = fresh({savesFreely: false});
  // Already here: the same preference, and a fact saved under the repository's old remote.
  await memory.apply(
    user,
    {
      kind: 'add',
      fields: {text: 'Only commit staged changes', confidence: 'observed'},
    },
    'user',
  );

  await memory.apply(
    oldRepo,
    {
      kind: 'add',
      fields: {text: 'Lint runs on commit', confidence: 'observed'},
    },
    'user',
  );

  const run = () =>
    importLegacyMemory({
      legacyDir,
      dataDir: dir,
      memory,
      watch,
      remotes: [{path: '/code/api', remote: 'github.com/acme/api'}],
    });

  assert.deepEqual(await run(), {entries: 2, moved: 1, rejections: 1});
  assert.deepEqual(
    (await memory.find({scopes: [user]})).map(e => e.text).sort(),
    ['Dislikes bordered tables', 'Only commit staged changes'],
  );

  assert.deepEqual(
    (await memory.find({scopes: [repo]})).map(e => e.text).sort(),
    ['Lint runs on commit', 'Tests run through turbo'],
  );

  assert.equal((await memory.find({scopes: [oldRepo]})).length, 0);
  // Kept as it was, and its arrival is in the history.
  const taken = await memory.get('m_1');
  assert.equal(taken!.createdAt, 1_790_000_000_000);
  assert.equal((await memory.history('m_1')).length, 1);

  const [d] = await watch.submit([
    cand('User likes long replies', {scope: 'user', from: 'user'}),
  ]);

  assert.equal(d!.guard, 'rejected');
  assert.equal(await run(), undefined, 'only once');
});
