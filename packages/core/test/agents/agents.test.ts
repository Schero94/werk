import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';
import {MockLanguageModelV4} from 'ai/test';

import {
  AGENT_TYPES,
  type AgentRecord,
  agentTools,
  MemoryAgentStore,
  Session,
} from '../../src/index.ts';
import {callsStep, tempSandbox, textStep} from '../helpers.ts';

function setup(
  steps: ReturnType<typeof textStep>[],
  store = new MemoryAgentStore(),
) {
  const {dir, sandbox} = tempSandbox();
  writeFileSync(path.join(dir, 'auth.ts'), 'export function login() {}\n');
  // Parent and subagent share the mock, so its replies are consumed in the order the calls happen.
  const model = new MockLanguageModelV4({doStream: steps});
  const events: CoreEvent[] = [];
  const session = new Session({
    id: 'thread-1',
    model,
    sandbox,
    loadTools: async () =>
      agentTools({
        model,
        modelName: 'Test Model',
        sandbox,
        store,
        parentId: 'thread-1',
      }),
    onEvent: e => events.push(e),
  });

  return {model, events, session, store};
}

const spawn = (id: string, input: object) =>
  callsStep(['spawn_agent', {description: 'Find login', ...input}, id]);

test('a subagent works in its own context and only its report reaches the parent', async () => {
  const {model, events, session, store} = setup([
    spawn('call-1', {task: 'Where is login defined?'}),
    callsStep(['read_file', {path: 'auth.ts'}, 'sub-1']),
    textStep('login is defined at auth.ts:1.'),
    textStep("It's in auth.ts."),
  ]);

  await session.handle({type: 'session.message', text: 'where is login?'});

  // The parent is told when to delegate, in its habits as well as the section, and what it costs.
  const parentSystem = JSON.stringify(model.doStreamCalls[0]!.prompt[0]);
  assert.match(
    parentSystem,
    /# How to work\\n- Look before you act[^\\]*\\n- Hand exploration that would mean reading across many files/,
  );

  assert.match(parentSystem, /It costs far more than doing the work yourself/);

  // The child got the brief, its own prompt, and only read-only tools.
  const childCall = model.doStreamCalls[1]!;
  assert.match(JSON.stringify(childCall.prompt), /n8n Loop subagent/);
  assert.match(JSON.stringify(childCall.prompt), /Where is login defined\?/);
  assert.deepEqual(childCall.tools?.map(t => t.name).sort(), [
    'list_files',
    'read_file',
    'run_command',
    'search',
  ]);

  // The parent's next call sees the report, not the file the child read.
  const parentPrompt = JSON.stringify(model.doStreamCalls[3]!.prompt);
  assert.match(parentPrompt, /login is defined at auth.ts:1/);
  assert.doesNotMatch(parentPrompt, /export function login/);

  const types = events.map(e => e.type);
  assert.ok(
    types.includes('agent.started') && types.includes('agent.finished'),
  );

  const started = events.find(e => e.type === 'agent.started');
  assert.equal(
    started?.type === 'agent.started' && started.model,
    'Test Model',
  );

  const agentEvents = events.filter(e => e.type.startsWith('agent.'));
  assert.ok(agentEvents.every(e => 'callId' in e && e.callId === 'call-1'));
  assert.equal(agentEvents.filter(e => e.type === 'agent.step').length, 2);
  assert.ok(
    events.some(
      e =>
        e.type === 'agent.tool' && e.tool === 'read_file' && e.status === 'ok',
    ),
  );

  // Four model calls of 10 in / 5 out: the subagent's two count towards the turn.
  const finished = events.at(-1);
  assert.deepEqual(finished?.type === 'turn.finished' && finished.usage, {
    inputTokens: 40,
    outputTokens: 20,
  });

  const record = store.load('call-1');
  assert.equal(record?.status, 'completed');
  assert.equal(record?.report, 'login is defined at auth.ts:1.');
  assert.equal(record?.model, 'Test Model');
  assert.ok(record && record.events.length > 0 && record.history.length === 4);
});

test('resuming a subagent that already finished returns its saved report without running it again', async () => {
  const store = new MemoryAgentStore();
  store.save(record({status: 'completed', report: 'Saved findings.'}));
  const {model, events, session} = setup(
    [
      spawn('call-2', {task: 'Where is login?', resume: 'call-1'}),
      textStep('Done.'),
    ],
    store,
  );

  await session.handle({type: 'session.message', text: 'continue'});

  assert.equal(model.doStreamCalls.length, 2);
  assert.match(
    JSON.stringify(model.doStreamCalls[1]!.prompt),
    /Saved findings\./,
  );

  const started = events.find(e => e.type === 'agent.started');
  assert.equal(started?.type === 'agent.started' && started.resumed, true);
});

test('an interrupted subagent resumes from its saved history', async () => {
  const store = new MemoryAgentStore();
  store.save(
    record({
      status: 'running',
      history: [
        {role: 'user', content: 'Where is login?'},
        {
          role: 'assistant',
          content: [
            {
              type: 'tool-call',
              toolCallId: 'sub-1',
              toolName: 'read_file',
              input: {path: 'auth.ts'},
            },
          ],
        },
      ],
    }),
  );

  const {model, session} = setup(
    [
      spawn('call-2', {task: 'Where is login?', resume: 'call-1'}),
      textStep('auth.ts:1'),
      textStep('Done.'),
    ],
    store,
  );

  await session.handle({type: 'session.message', text: 'continue'});

  const childPrompt = JSON.stringify(model.doStreamCalls[1]!.prompt);
  assert.match(
    childPrompt,
    /Interrupted: n8n Loop stopped while this call was running/,
  );

  assert.match(childPrompt, /You were interrupted before you finished/);
  const saved = store.load('call-1');
  assert.equal(saved?.status, 'completed');
  assert.equal(saved?.report, 'auth.ts:1');
});

test('a subagent that runs out of steps says how to resume it', async () => {
  const store = new MemoryAgentStore();
  const {model, session} = setup(
    [
      spawn('call-1', {task: 'Look around'}),
      ...Array.from({length: AGENT_TYPES.explore!.maxSteps}, (_, i) =>
        callsStep(['list_files', {}, `sub-${i}`]),
      ),
      textStep('Done.'),
    ],
    store,
  );

  await session.handle({type: 'session.message', text: 'explore'});

  const parentPrompt = JSON.stringify(model.doStreamCalls.at(-1)!.prompt);
  assert.match(parentPrompt, /it used all its steps/);
  assert.match(parentPrompt, /resume: \\"call-1\\"/);
  assert.equal(store.load('call-1')?.status, 'step-limit');
});

function record(patch: Partial<AgentRecord>): AgentRecord {
  return {
    id: 'call-1',
    agent: 'explore',
    description: 'Find login',
    task: 'Where is login?',
    status: 'running',
    history: [],
    pending: [],
    events: [],
    usage: {inputTokens: 0, outputTokens: 0},
    startedAt: 0,
    updatedAt: 0,
    ...patch,
  };
}
