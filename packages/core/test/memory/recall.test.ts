import assert from 'node:assert/strict';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {LanguageModelV4StreamPart} from '@ai-sdk/provider';
import type {MemoryEntry, MemoryScope, MemoryStore} from '@n8n-loop/protocol';
import {LocalSandbox} from '@n8n-loop/sandbox';
import {type ModelMessage, simulateReadableStream} from 'ai';
import {MockLanguageModelV4} from 'ai/test';

import {
  callsSubject,
  cueWords,
  memoryTools,
  parseDream,
  recallMemory,
  recallNote,
  Session,
} from '../../src/index.ts';
import {alignLabels} from '../../src/intelligence/memory/classify.ts';

const repo: MemoryScope = {kind: 'repo', remote: 'github.com/acme/api'};
const user: MemoryScope = {kind: 'user'};
const hex: MemoryScope = {kind: 'system', name: 'hex'};

let n = 0;

const entry = (text: string, over: Partial<MemoryEntry> = {}): MemoryEntry => ({
  id: `m_0000000${++n}`,
  text,
  topic: 'general',
  scope: repo,
  source: 'thread:t1',
  origin: 'agent',
  confidence: 'observed',
  status: 'active',
  createdAt: Date.UTC(2026, 9, 1),
  updatedAt: Date.UTC(2026, 9, 1),
  version: 1,
  ...over,
});

const staged = entry('Only commit staged changes, never stage files yourself', {
  scope: user,
  cues: ['commit', 'git', 'push'],
});

const tables = entry('Dislikes bordered tables; prefers a minimal look', {
  scope: user,
  cues: ['ui', 'design', 'table', 'layout'],
});

const dmg = entry('Building the desktop DMG must run outside the sandbox', {
  topic: 'release',
});

const hooks = entry('Pre-commit hooks run oxlint and oxfmt on staged files');
const models = entry('New models default to a 200k context window cap');
const dashboards = entry('Dashboards are published from the app builder', {
  scope: hex,
});

const all = [staged, tables, dmg, hooks, models, dashboards];
const texts = (
  text: string,
  extra: Parameters<typeof recallMemory>[0] | {} = {},
) => recallMemory({entries: all, text, ...extra}).map(r => r.entry.text);

test('recall finds an entry by its cues even when its own words are not in the message', () => {
  assert.deepEqual(texts('Tidy the settings page layout a bit'), [tables.text]);
});

test('recall needs two of an entry’s words, or one cue; one shared word is not enough', () => {
  assert.deepEqual(texts('Is the sandbox slow today?'), []);
  assert.deepEqual(texts('Build the desktop DMG for me'), [dmg.text]);
  assert.deepEqual(texts('What is the weather like'), []);
});

test('recall ranks what the message is most about first, and strength breaks near ties', () => {
  assert.deepEqual(texts('commit and push this'), [staged.text]);
  assert.deepEqual(texts('commit the staged files'), [staged.text, hooks.text]);

  const boosted = recallMemory({
    entries: all,
    text: 'commit the staged files',
    strength: id => (id === hooks.id ? 3 : 1),
  });

  assert.equal(boosted[0]!.entry.id, hooks.id);
});

test('an outside system’s entries come up only when the work touches it', () => {
  assert.deepEqual(texts('Publish the dashboards'), []);
  assert.deepEqual(texts('Publish the dashboards in Hex'), [dashboards.text]);
  // A tool of its was just called: its entries count without a matching word.
  assert.deepEqual(texts('', {systems: ['hex']}), [dashboards.text]);
});

test('recall leaves out what the caller excludes and what is not active', () => {
  assert.deepEqual(
    texts('commit the staged files', {
      exclude: (e: MemoryEntry) => e.id === staged.id,
    }),
    [hooks.text],
  );

  assert.deepEqual(
    recallMemory({
      entries: [{...dmg, status: 'stale'}],
      text: 'Build the desktop DMG',
    }),
    [],
  );
});

test('a step’s calls say which systems were touched and which commands ran', () => {
  assert.deepEqual(
    callsSubject([
      {tool: 'call_tool', input: {namespace: 'Hex', tool: 'run_cell'}},
      {tool: 'mcp__linear__get_issue', input: {}},
      {tool: 'run_command', input: {command: 'git commit -m "x"'}},
      {tool: 'read_file', input: {path: 'src/memory.ts'}},
    ]),
    {text: 'git commit -m "x"', systems: ['hex', 'linear']},
  );
});

test('the note says where each entry belongs and keeps its details', () => {
  const note = recallNote([
    {...dmg, details: [{key: 'command', value: 'pnpm dist'}]},
    {...staged, confidence: 'inferred'},
  ]);

  assert.match(note, /^From long-term memory/);
  assert.match(
    note,
    /outside the sandbox \{command: pnpm dist\} \[project; id: /,
  );

  assert.match(note, /\[yours; id: m_\d+; inferred\]/);
});

// The memory provider's note source

function provider(entries: MemoryEntry[], recalled: string[][] = []) {
  const store = {
    find: async ({scopes}: {scopes: MemoryScope[]}) =>
      entries.filter(e => scopes.some(s => s.kind === e.scope.kind)),
    scopes: async () => [{scope: hex, count: 1}],
    watch: () => () => {},
  } as unknown as MemoryStore;

  return memoryTools({
    store,
    threadId: 't1',
    project: repo,
    onRecalled: ids => recalled.push(ids),
    strength: () => ({}),
  });
}

test('the memory provider tells an entry once, when a message or a call touches it', async () => {
  const recalled: string[][] = [];
  const [source] = (await provider(all, recalled)).notes!;
  assert.equal(source!.withContext, true);

  const first = await source!.check({moment: 'turn', text: 'commit this'});
  assert.match(first!.text, /Only commit staged changes/);
  assert.deepEqual(recalled[0]!.slice(0, 1), [staged.id]);

  // What was told is in the key the thread keeps, so the same message tells nothing new.
  const again = await source!.check({
    moment: 'turn',
    text: 'commit this',
    last: first!.key,
  });

  assert.equal(again, undefined);

  const step = await source!.check({
    moment: 'step',
    calls: [{tool: 'call_tool', input: {namespace: 'hex', tool: 'run_cell'}}],
    last: first!.key,
  });

  assert.match(step!.text, /Dashboards are published/);
  assert.equal(
    await source!.check({moment: 'step', calls: [], last: step!.key}),
    undefined,
  );
});

test('entries the context already shows in full are not told again', async () => {
  const [source] = (await provider([{...staged, core: true}, hooks])).notes!;
  const note = await source!.check({
    moment: 'turn',
    text: 'commit staged files',
  });

  assert.doesNotMatch(note!.text, /never stage files yourself/);
  assert.match(note!.text, /Pre-commit hooks/);
});

// The session gives the note with the first message's context, and later in a reminder

const reply = (text: string) => ({
  stream: simulateReadableStream<LanguageModelV4StreamPart>({
    chunks: [
      {type: 'text-start', id: 't'},
      {type: 'text-delta', id: 't', delta: text},
      {type: 'text-end', id: 't'},
      {
        type: 'finish',
        usage: {
          inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
          outputTokens: {total: 5, text: 5, reasoning: 0},
        },
        finishReason: {unified: 'stop', raw: 'end_turn'},
      },
    ],
  }),
});

const userTexts = (history: readonly ModelMessage[]) =>
  history.flatMap(m =>
    m.role === 'user'
      ? [
          typeof m.content === 'string'
            ? m.content
            : m.content.map(p => (p.type === 'text' ? p.text : '')).join(''),
        ]
      : [],
  );

test('a thread’s first message carries what memory holds about it, and a later one a reminder', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-recall-'));
  const tools = await provider(all);
  const session = new Session({
    model: new MockLanguageModelV4({
      doStream: [reply('ok'), reply('ok'), reply('ok')],
    }),
    sandbox: new LocalSandbox({root: dir, isolation: 'none'}),
    loadTools: async () => tools,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'Please commit this'});
  await session.handle({
    type: 'session.message',
    text: 'Now build the desktop DMG',
  });

  await session.handle({type: 'session.message', text: 'Commit again please'});
  const [first, second, third] = userTexts(session.history);

  assert.match(first!, /^<context>/);
  assert.match(
    first!,
    /<\/context>\n<system_reminder>\nFrom long-term memory[\s\S]*Only commit staged changes/,
  );

  assert.match(second!, /<system_reminder>[\s\S]*outside the sandbox/);
  assert.doesNotMatch(second!, /Only commit staged changes/);
  // Already told in this thread.
  assert.doesNotMatch(third!, /From long-term memory/);
});

// Cues and the profile, from the classifier and dreaming

test('cues are single lowercase words, each once', () => {
  assert.deepEqual(cueWords(['Git Commit', 'commit', 'UI', 'x', '']), [
    'git',
    'commit',
    'ui',
  ]);

  const [label] = alignLabels(
    [
      {
        index: 1,
        kind: 'preference',
        about: 'user',
        sameAs: 0,
        cues: ['Commit', 'git push'],
        why: '',
      },
    ],
    1,
    [],
  );

  assert.deepEqual(label!.cues, ['commit', 'git', 'push']);
});

test('dreaming fills in missing cues and writes the user’s profile, which only PROFILE may change', () => {
  const mine = [1, 2, 3, 4, 5].map(i =>
    entry(`Preference number ${i}`, {id: `u${i}`, scope: user}),
  );

  const withCues = {...mine[1]!, cues: ['plan']};
  const out = parseDream(
    [
      'CUES u1 | Commit, git, push',
      'CUES u2 | other, words',
      'PROFILE Works in small steps. Wants previews, not diagrams.',
    ].join('\n'),
    [mine[0]!, withCues, ...mine.slice(2)],
    user,
    'dream:x',
  );

  assert.deepEqual(
    out.map(p => p.change),
    [
      {
        kind: 'update',
        entryId: 'u1',
        fields: {cues: ['commit', 'git', 'push']},
      },
      {
        kind: 'add',
        fields: {
          text: 'Works in small steps. Wants previews, not diagrams.',
          topic: 'profile',
          core: true,
          confidence: 'inferred',
          evidence: {
            kind: 'other',
            note: 'A summary of the entries about the user.',
          },
        },
      },
    ],
  );

  const profile = entry('Old summary', {
    id: 'p1',
    scope: user,
    topic: 'profile',
    core: true,
  });

  const next = parseDream(
    'STALE p1 | old\nMERGE p1, u1 | general | merged\nPROFILE New summary.\nCORE u1',
    [profile, ...mine],
    user,
    'dream:x',
  );

  assert.deepEqual(
    next.map(p => p.change),
    [
      {kind: 'update', entryId: 'p1', fields: {text: 'New summary.'}},
      {kind: 'update', entryId: 'u1', fields: {core: true}},
    ],
  );

  // A project's memory has no profile, and too few entries say too little.
  assert.deepEqual(parseDream('PROFILE x y z', mine, repo, 'dream:x'), []);
  assert.deepEqual(
    parseDream('PROFILE x y z', mine.slice(0, 2), user, 'dream:x'),
    [],
  );
});
