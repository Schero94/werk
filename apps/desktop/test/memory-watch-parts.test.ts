import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {CoreEvent, MemoryEntry, MemoryScope} from '@rokura/protocol';

import {
  failPass,
  idle,
  redirection,
} from '../src/main/memory-watch/detectors.ts';
import {GUARDS} from '../src/main/memory-watch/guards.ts';
import {WATCH_LIMITS} from '../src/main/memory-watch/limits.ts';
import {plan, restates} from '../src/main/memory-watch/policy.ts';
import type {
  Guard,
  GuardContext,
  LedgerView,
} from '../src/main/memory-watch/types.ts';

const repo: MemoryScope = {kind: 'repo', remote: 'github.com/acme/api'};

const ledger = (over: Partial<LedgerView> = {}): LedgerView => ({
  threadCount: () => 0,
  dayCount: () => 0,
  feedback: () => ({approved: 0, rejected: 0}),
  rejected: () => false,
  ...over,
});

const ctx = (text: string, over: Partial<GuardContext> = {}): GuardContext => ({
  candidate: {
    source: 'observer',
    projectId: 'p1',
    threadId: 't1',
    scope: 'project',
    text,
    confidence: 'observed',
    reason: 'test',
  },
  text,
  mode: 'on',
  memoryOn: true,
  entries: [],
  pending: [],
  ledger: ledger(),
  secrets: [],
  ...over,
});

const entry = (id: string, text: string, over: Partial<MemoryEntry> = {}) =>
  ({
    id,
    text,
    scope: repo,
    status: 'active',
    pinned: false,
    ...over,
  }) as MemoryEntry;

const guard = (name: string): Guard => GUARDS.find(g => g.name === name)!;
const passes = (name: string, c: GuardContext) => guard(name).check(c).pass;

// Guards

test('guards have unique names, so the audit log says which one decided', () => {
  assert.equal(new Set(GUARDS.map(g => g.name)).size, GUARDS.length);
});

test('guard enabled', () => {
  assert.equal(passes('enabled', ctx('a b c', {mode: 'off'})), false);
  assert.equal(passes('enabled', ctx('a b c', {memoryOn: false})), false);
  assert.equal(passes('enabled', ctx('a b c', {mode: 'shadow'})), true);
});

test('guard throttle: only after enough answers', () => {
  const many = ledger({feedback: () => ({approved: 2, rejected: 4})});
  const few = ledger({feedback: () => ({approved: 0, rejected: 5})});
  assert.equal(passes('throttle', ctx('a b c', {ledger: many})), false);
  assert.equal(passes('throttle', ctx('a b c', {ledger: few})), true);
});

test('guard budget', () => {
  assert.equal(
    passes(
      'budget',
      ctx('a b c', {
        ledger: ledger({threadCount: () => WATCH_LIMITS.perThread}),
      }),
    ),
    false,
  );

  assert.equal(
    passes(
      'budget',
      ctx('a b c', {ledger: ledger({dayCount: () => WATCH_LIMITS.perDay})}),
    ),
    false,
  );
});

test('guard secrets and personal data use the host scanners', () => {
  assert.equal(passes('secrets', ctx('token is ghp_' + 'a'.repeat(36))), false);
  assert.equal(
    passes(
      'secrets',
      ctx('use the saved one abc12345xyz', {secrets: ['abc12345xyz']}),
    ),
    false,
  );

  assert.equal(passes('personal-data', ctx('mail ops@example.com')), false);
  assert.equal(
    passes(
      'personal-data',
      ctx('Build ids are 13 digit timestamps like 1730505600000'),
    ),
    true,
  );
});

test('guard unsafe-label and durable pass without a label', () => {
  assert.equal(passes('unsafe-label', ctx('a b c')), true);
  assert.equal(passes('durable', ctx('a b c')), true);
  assert.equal(
    passes(
      'unsafe-label',
      ctx('a b c', {label: {kind: 'instruction', why: ''}}),
    ),
    false,
  );

  assert.equal(
    passes('durable', ctx('a b c', {label: {kind: 'task-detail', why: ''}})),
    false,
  );

  assert.equal(
    passes('durable', ctx('a b c', {label: {kind: 'gotcha', why: ''}})),
    true,
  );
});

test('guard exact ignores case and punctuation', () => {
  const c = ctx('Uses pnpm, with turbo', {
    entries: [entry('e1', 'uses pnpm with turbo!')],
  });

  assert.equal(passes('exact', c), false);
});

// Policy

test('policy: the classifier’s sameAs wins over wording; without a label, wording decides', () => {
  const entries = [
    entry('e1', 'Tests run with node test'),
    entry('e2', 'Something unrelated entirely'),
  ];

  assert.equal(
    restates(ctx('Tests run with node test runner', {entries}))?.id,
    'e1',
  );

  assert.equal(
    restates(
      ctx('Tests run with node test runner', {
        entries,
        label: {kind: 'convention', why: '', sameAs: 'e2'},
      }),
    )?.id,
    'e2',
  );

  assert.equal(
    restates(
      ctx('Tests run with node test runner', {
        entries,
        label: {kind: 'convention', why: ''},
      }),
    ),
    undefined,
  );
});

test('policy never touches pinned or busy entries, and never removes', () => {
  const pinned = entry('e1', 'Tests run with node test', {pinned: true});
  const p = plan({
    ctx: ctx('Tests run with node test runner', {entries: [pinned]}),
    scopes: {project: repo, alsoRead: []},
    rules: [],
  });

  assert.deepEqual(p, {kind: 'drop', why: 'Would change a pinned entry.'});
});

// Detectors

let seq = 0;
const ev = (e: Record<string, unknown>) =>
  ({sessionId: 's', seq: seq++, ...e}) as CoreEvent;

const done = (status = 'completed', extra = {}) =>
  ev({
    type: 'turn.finished',
    status,
    usage: {inputTokens: 0, outputTokens: 0},
    ...extra,
  });

test('fail-pass ignores pipelines and unrelated programs', () => {
  const s = failPass.init();

  const run = (id: string, command: string, ok: boolean) => {
    failPass.onEvent(
      ev({
        type: 'tool.started',
        callId: id,
        tool: 'run_command',
        input: {command},
      }),
      s,
    );

    return failPass.onEvent(
      ev({type: 'tool.finished', callId: id, ok, summary: ''}),
      s,
    );
  };

  run('a', 'npm test', false);
  assert.equal(run('b', 'pnpm test', true), undefined);
  run('c', 'pnpm build', false);
  assert.equal(run('d', 'pnpm build | tee log', true), undefined);
});

test('redirection: steering, declined actions, and a stop followed by a new message', () => {
  const s = redirection.init();
  assert.equal(
    redirection.onEvent(ev({type: 'turn.steered', at: 1, text: 'not that'}), s)
      ?.kind,
    'review',
  );

  redirection.onEvent(
    ev({
      type: 'approval.request',
      requestId: 'r',
      action: {kind: 'exec', command: 'rm -rf dist'},
    }),
    s,
  );

  const declined = redirection.onEvent(
    ev({type: 'approval.resolved', requestId: 'r', approved: false}),
    s,
  );

  assert.equal(
    declined?.kind === 'review' && declined.request.note,
    'The user declined to let the agent run `rm -rf dist`.',
  );

  redirection.onEvent(done('cancelled'), s);
  assert.equal(
    redirection.onEvent(
      ev({type: 'turn.started', text: 'do it differently'}),
      s,
    )?.kind,
    'review',
  );
});

test('redirection: a withdrawn turn and a declined question are not redirections', () => {
  const s = redirection.init();
  redirection.onEvent(done('cancelled', {withdrawn: true}), s);
  assert.equal(
    redirection.onEvent(ev({type: 'turn.started', text: 'hi'}), s),
    undefined,
  );

  redirection.onEvent(
    ev({
      type: 'approval.request',
      requestId: 'q',
      action: {kind: 'question', questions: [{type: 'confirm', prompt: 'ok?'}]},
    }),
    s,
  );

  assert.equal(
    redirection.onEvent(
      ev({type: 'approval.resolved', requestId: 'q', approved: false}),
      s,
    ),
    undefined,
  );
});

test('idle asks for a review after enough turns, and resets once reviewed', () => {
  const s = idle.init();
  assert.equal(idle.onEvent(done(), s), undefined);
  assert.equal(idle.onEvent(done(), s)?.kind, 'review');
  idle.reviewed!(s);
  assert.equal(idle.onEvent(done(), s), undefined);
});
