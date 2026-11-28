import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {Tool} from '@n8n-loop/core';
import type {CoreEvent} from '@n8n-loop/protocol';
import {LocalSandbox} from '@n8n-loop/sandbox';
import {z} from 'zod';

import {testEnv} from './host-env.ts';

const dir = mkdtempSync(path.join(tmpdir(), 'rokura-durable-'));
const work = mkdtempSync(path.join(tmpdir(), 'rokura-work-'));
writeFileSync(path.join(work, 'a.txt'), 'alpha\n');

const env = testEnv(dir);

async function load() {
  const {WorkspaceStore} = await import('../src/stores/workspace-store.ts');

  const {SettingsStore} = await import('../src/stores/settings-store.ts');
  const {ThreadRegistry} = await import('../src/threads/thread-registry.ts');

  return {WorkspaceStore, SettingsStore, ThreadRegistry};
}

const usage = {
  inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
  outputTokens: {total: 5, text: 5, reasoning: 0},
};

/** A language model that streams the given replies in order. */
function fakeModel(replies: unknown[][]) {
  let next = 0;

  return {
    specificationVersion: 'v4',
    provider: 'fake',
    modelId: 'fake',
    supportedUrls: {},
    async doGenerate() {
      throw new Error('unused');
    },
    async doStream() {
      const chunks = replies[next++] ?? [];

      return {
        stream: new ReadableStream({
          start(c) {
            for (const chunk of chunks) c.enqueue(chunk);
            c.close();
          },
        }),
      };
    },
  };
}

const call = (toolName: string, input: object, toolCallId: string) => ({
  type: 'tool-call',
  toolCallId,
  toolName,
  input: JSON.stringify(input),
});

const finish = (unified: string) => ({
  type: 'finish',
  usage,
  finishReason: {unified, raw: unified},
});

test('a turn that dies mid-step keeps its finished steps and is marked interrupted', async () => {
  const {WorkspaceStore, SettingsStore, ThreadRegistry} = await load();
  const store = await WorkspaceStore.open(null, dir);
  const project = store.createProject({
    name: 'p',
    sources: [{kind: 'folder', path: work}],
  });

  const thread = store.createThread(project.id, 'read and hang');

  // A tool that never returns stands in for the app dying while a call runs.
  let started!: () => void;
  const hanging = new Promise<void>(r => {
    started = r;
  });

  const hang: Tool = {
    spec: {
      description: 'never finishes',
      inputSchema: z.object({}),
      jsonSchema: {},
      parse: input => ({ok: true, input}),
    },
    policy: {},
    run: (_input, ctx) =>
      new Promise((_resolve, reject) => {
        started();
        ctx.signal.addEventListener('abort', () =>
          reject(new Error('aborted')),
        );
      }),
  };

  const model = fakeModel([
    [
      call('read_file', {path: 'a.txt'}, 'c1'),
      call('hang', {}, 'c2'),
      finish('tool-calls'),
    ],
  ]);

  const registry = new ThreadRegistry({
    settings: await SettingsStore.open(env),
    store,
    runtime: () =>
      ({
        model,
        sandbox: new LocalSandbox({root: work, isolation: 'none'}),
        inputs: {image: true, pdf: false},
      }) as never,
    extraTools: async () => ({tools: {hang}}),
    onEvent: () => {},
    onTurnFinished: () => {},
    onStatusChanged: () => {},
    onThreadChanged: () => {},
    onTurnWithdrawn: () => {},
  });

  const turn = (await registry.session(thread.id)).handle({
    type: 'session.message',
    text: 'read a.txt, then hang',
  });

  await hanging;
  await store.file.flush();
  await new Promise(r => setTimeout(r, 50));

  // The app "crashes" here: nothing was saved at the end of the turn. A fresh start reads what's on disk.
  const restarted = await WorkspaceStore.open(null, dir);
  assert.equal(
    restarted.thread(thread.id)?.interrupted,
    true,
    'the sidebar can flag the thread before it is opened',
  );

  const after = await restarted.loadThread(thread.id);

  const roles = after.history.map(m => m.role);
  assert.deepEqual(roles, ['user', 'assistant', 'tool']);
  const results = JSON.stringify(after.history[2]);
  assert.match(
    results,
    /alpha/,
    "the read that finished is kept, so it needn't run again",
  );

  assert.match(
    results,
    /Interrupted: n8n Loop stopped while this call was running/,
  );

  const last = after.events.at(-1);
  assert.equal(last?.type === 'turn.finished' && last.status, 'interrupted');
  assert.deepEqual(last?.type === 'turn.finished' && last.usage, {
    inputTokens: 10,
    outputTokens: 5,
  });

  assert.ok(
    after.events.some(e => e.type === 'tool.finished' && e.callId === 'c1'),
  );

  // Recovery is saved, and happens once.
  assert.equal(
    existsSync(path.join(dir, 'threads', `${thread.id}.journal.jsonl`)),
    false,
  );

  assert.deepEqual(
    await (await WorkspaceStore.open(null, dir)).loadThread(thread.id),
    after,
  );

  registry.shutdown();
  await turn;
});

test('a thread stays waiting while its card is open, whatever else the turn emits', async () => {
  const {WorkspaceStore, SettingsStore, ThreadRegistry} = await load();
  const {askUserTools} = await import('@n8n-loop/core');
  const store = await WorkspaceStore.open(null, dir);
  const project =
    store.projects[0] ??
    store.createProject({name: 'p', sources: [{kind: 'folder', path: work}]});

  const thread = store.createThread(project.id, 'ask');
  const question = {type: 'confirm', prompt: 'Go on?'};
  const model = fakeModel([
    [call('ask_user', {questions: [question]}, 'q1'), finish('tool-calls')],
    [
      {type: 'text-start', id: 't'},
      {type: 'text-end', id: 't'},
      finish('stop'),
    ],
    // Background calls after the turn (e.g. the title) get a plain reply.
    [finish('stop')],
    [finish('stop')],
  ]);

  let asked!: (requestId: string) => void;
  const request = new Promise<string>(r => {
    asked = r;
  });

  const registry = new ThreadRegistry({
    settings: await SettingsStore.open(env),
    store,
    runtime: () =>
      ({
        model,
        sandbox: new LocalSandbox({root: work, isolation: 'none'}),
        inputs: {image: true, pdf: false},
      }) as never,
    extraTools: async () => ({tools: askUserTools().tools}),
    onEvent: e => {
      if (e.type === 'approval.request') asked(e.requestId);
    },
    onTurnFinished: () => {},
    onStatusChanged: () => {},
    onThreadChanged: () => {},
    onTurnWithdrawn: () => {},
  });

  const session = await registry.session(thread.id);
  const turn = session.handle({type: 'session.message', text: 'ask me'});
  const requestId = await request;
  assert.equal(registry.status(thread.id), 'waiting');

  // A background command's output arrives while the card is open, as from a dev server started earlier.
  (
    registry as unknown as {
      onSessionEvent(id: string, e: CoreEvent): void;
    }
  ).onSessionEvent(thread.id, {
    type: 'tool.output',
    callId: 'bg',
    chunk: 'listening\n',
    sessionId: thread.id,
    seq: 999,
  } as CoreEvent);

  assert.equal(registry.status(thread.id), 'waiting');

  await session.handle({
    type: 'approval.respond',
    requestId,
    decision: 'approve',
    revised: {kind: 'question', questions: [question], answers: [{yes: true}]},
  } as never);

  await turn;
  assert.equal(registry.status(thread.id), 'idle');
  registry.shutdown();
});

test('a call still waiting for approval is recorded as not run, and a torn last line is dropped', async () => {
  const {WorkspaceStore} = await load();
  const store = await WorkspaceStore.open(null, dir);
  const project = store.projects[0]!;
  const thread = store.createThread(project.id, 'approval');
  const ev = (seq: number, e: object) =>
    ({sessionId: thread.id, seq, ...e}) as CoreEvent;

  await store.appendJournal(thread.id, {
    checkpoint: {
      at: 0,
      messages: [{role: 'user', content: 'write it'}],
      pending: [],
    },
    events: [ev(0, {type: 'turn.started', text: 'write it'})],
  });

  await store.appendJournal(thread.id, {
    checkpoint: {
      at: 1,
      messages: [
        {
          role: 'assistant',
          content: [
            {
              type: 'tool-call',
              toolCallId: 'w1',
              toolName: 'write_file',
              input: {path: 'x', content: ''},
            },
          ],
        },
      ],
      pending: [],
    },
    events: [
      ev(1, {
        type: 'tool.started',
        callId: 'w1',
        tool: 'write_file',
        input: {},
      }),
      ev(2, {
        type: 'approval.request',
        requestId: 'r1',
        callId: 'w1',
        action: {kind: 'write', path: 'x', preview: ''},
      }),
    ],
  });

  writeFileSync(
    path.join(dir, 'threads', `${thread.id}.journal.jsonl`),
    '{"events":[{"type":"assist',
    {flag: 'a'},
  );

  const data = await (
    await WorkspaceStore.open(null, dir)
  ).loadThread(thread.id);

  assert.equal(data.history.length, 3);
  assert.match(
    JSON.stringify(data.history[2]),
    /Not run: n8n Loop stopped before this call ran/,
  );

  assert.deepEqual(
    data.events.map(e => e.seq),
    [0, 1, 2, 3],
  );
});

test('a leftover journal of a turn that was saved whole changes nothing', async () => {
  const {WorkspaceStore} = await load();
  const store = await WorkspaceStore.open(null, dir);
  const thread = store.createThread(store.projects[0]!.id, 'stale');
  const events = [
    {type: 'turn.started', sessionId: thread.id, seq: 0, text: 'hi'},
    {
      type: 'turn.finished',
      sessionId: thread.id,
      seq: 1,
      status: 'completed',
      usage: {inputTokens: 1, outputTokens: 1},
    },
  ] as CoreEvent[];

  const history = [
    {role: 'user' as const, content: 'hi'},
    {
      role: 'assistant' as const,
      content: [{type: 'text' as const, text: 'hello'}],
    },
  ];

  await store.saveThread(thread.id, {history, events});
  await store.appendJournal(thread.id, {
    checkpoint: {at: 0, messages: [history[0]!], pending: []},
    events: [events[0]!],
  });

  assert.deepEqual(
    await (await WorkspaceStore.open(null, dir)).loadThread(thread.id),
    {
      history,
      events,
    },
  );
});

test('a turn another running copy of the app is writing is left alone', async () => {
  const {WorkspaceStore} = await load();
  const store = await WorkspaceStore.open(null, dir);
  const thread = store.createThread(store.projects[0]!.id, 'elsewhere');
  const file = path.join(dir, 'threads', `${thread.id}.journal.jsonl`);
  const entry = {
    events: [{type: 'turn.started', sessionId: thread.id, seq: 0, text: 'hi'}],
    pid: process.ppid,
  };

  writeFileSync(file, `${JSON.stringify(entry)}\n`);

  const data = await store.loadThread(thread.id);

  assert.equal(data.events.length, 0);
  assert.ok(existsSync(file));
});

test("a thread file that can't be read is moved aside rather than overwritten", async () => {
  const {WorkspaceStore} = await load();
  const store = await WorkspaceStore.open(null, dir);
  const thread = store.createThread(store.projects[0]!.id, 'corrupt');
  writeFileSync(
    path.join(dir, 'threads', `${thread.id}.json`),
    '{"history":[{"role":"us',
  );

  assert.deepEqual(await store.loadThread(thread.id), {
    history: [],
    events: [],
  });

  const aside = readdirSync(path.join(dir, 'threads')).filter(f =>
    f.startsWith(`${thread.id}.corrupt-`),
  );

  assert.equal(aside.length, 1);
  assert.equal(
    readFileSync(path.join(dir, 'threads', aside[0]!), 'utf8'),
    '{"history":[{"role":"us',
  );

  // Saving leaves no temporary files behind.
  assert.ok(
    !readdirSync(path.join(dir, 'threads')).some(f => f.endsWith('.tmp')),
  );
});

test('subagent records are kept per thread under safe names', async () => {
  const {WorkspaceStore} = await load();
  const store = await WorkspaceStore.open(null, dir);
  const thread = store.createThread(store.projects[0]!.id, 'agents');
  const agents = store.agentStore(thread.id);
  const record = {
    id: 'toolu_01',
    agent: 'explore',
    description: 'd',
    task: 't',
    status: 'running' as const,
    history: [],
    pending: [],
    events: [],
    usage: {inputTokens: 0, outputTokens: 0},
    startedAt: 0,
    updatedAt: 0,
  };

  agents.save(record);
  assert.deepEqual(agents.load('toolu_01'), record);
  assert.equal(agents.load('missing'), undefined);
  assert.throws(
    () => agents.save({...record, id: '../escape'}),
    /Invalid subagent id/,
  );

  store.deleteThread(thread.id);
  await new Promise(r => setTimeout(r, 50));
  assert.equal(store.agentStore(thread.id).load('toolu_01'), undefined);
});
