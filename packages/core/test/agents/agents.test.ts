import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';

import type {CoreEvent} from '@n8n-loop/protocol';
import {MockLanguageModelV4} from 'ai/test';
import {z} from 'zod';

import {
  AGENT_TYPES,
  MemoryAgentStore,
} from '../../src/control/capabilities/agents/agents.ts';
import {
  defineTool,
  ok,
  type Tool,
  toolFromDef,
} from '../../src/control/capabilities/tools/define-tool.ts';
import type {ToolNamespace} from '../../src/control/capabilities/tools/tool-catalog.ts';
import {type AgentRecord, agentTools, Session} from '../../src/index.ts';
import {callsStep, tempSandbox, textStep} from '../helpers.ts';

function setup(
  steps: ReturnType<typeof textStep>[],
  store = new MemoryAgentStore(),
  services?: ToolNamespace[],
  extra: {maxSteps?: number; timeoutMs?: number; maxConcurrent?: number} = {},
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
        ...(services ? {services} : {}),
        ...extra,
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

test('the step limit set for subagents replaces their own', async () => {
  const store = new MemoryAgentStore();
  const {model, session} = setup(
    [
      spawn('call-1', {task: 'Look around'}),
      ...Array.from({length: 3}, (_, i) =>
        callsStep(['list_files', {}, `sub-${i}`]),
      ),
      textStep('Done.'),
    ],
    store,
    undefined,
    {maxSteps: 3},
  );

  await session.handle({type: 'session.message', text: 'explore'});

  // The parent's call, three for the subagent, and the parent's reply after it.
  assert.equal(model.doStreamCalls.length, 5);
  assert.match(
    JSON.stringify(model.doStreamCalls.at(-1)!.prompt),
    /it used all its steps/,
  );

  assert.equal(store.load('call-1')?.status, 'step-limit');
});

test('a subagent that runs past its time limit stops and says how to resume it', async () => {
  const store = new MemoryAgentStore();
  const {model, session} = setup(
    [spawn('call-1', {task: 'Look around'}), textStep('Done.')],
    store,
    undefined,
    {timeoutMs: 1},
  );

  // The subagent's first model call outlasts the limit, so it ends aborted.
  const doStream = model.doStream.bind(model);
  let calls = 0;

  model.doStream = async opts => {
    const signal = opts.abortSignal;
    if (++calls === 2 && signal)
      await new Promise((_, reject) => {
        if (signal.aborted) reject(signal.reason);
        signal.addEventListener('abort', () => reject(signal.reason));
      });

    return doStream(opts);
  };

  await session.handle({type: 'session.message', text: 'explore'});

  assert.match(
    JSON.stringify(model.doStreamCalls.at(-1)!.prompt),
    /it ran out of time/,
  );
});

test('subagents past the limit at once wait for a free slot', async () => {
  const {events, session} = setup(
    [
      callsStep(
        ['spawn_agent', {description: 'One', task: 'First'}, 'call-1'],
        ['spawn_agent', {description: 'Two', task: 'Second'}, 'call-2'],
      ),
      textStep('First done.'),
      textStep('Second done.'),
      textStep('Both done.'),
    ],
    undefined,
    undefined,
    {maxConcurrent: 1},
  );

  await session.handle({type: 'session.message', text: 'two things'});

  // The second starts only once the first has finished.
  const order = events
    .filter(e => e.type === 'agent.started' || e.type === 'agent.finished')
    .map(e => `${e.type}:${'callId' in e ? e.callId : ''}`);

  assert.deepEqual(order, [
    'agent.started:call-1',
    'agent.finished:call-1',
    'agent.started:call-2',
    'agent.finished:call-2',
  ]);
});

/** A connected service's tool as an MCP server gives it: asked about unless the policy lets it through. */
function serviceTool(name: string, readOnly: boolean, ran: string[]): Tool {
  const tool = toolFromDef(
    defineTool({
      description: `${name} in the tracker.`,
      schema: z.object({}),
      approval: async input => ({
        decision: 'ask',
        action: {kind: 'mcp', server: 'tracker', tool: name, input},
      }),
      async run() {
        ran.push(name);

        return ok('3 open issues', name);
      },
    }),
  );

  return {...tool, policy: {...tool.policy, readOnly}};
}

test("a subagent reads connected services without asking, and can't reach the tools that change them", async () => {
  const ran: string[] = [];
  const call = (tool: string, id: string) =>
    callsStep(['call_tool', {namespace: 'tracker', tool}, id]);

  const {model, events, session} = setup(
    [
      spawn('call-1', {task: 'How many issues are open?'}),
      call('list_issues', 'sub-1'),
      call('create_issue', 'sub-2'),
      textStep('3 issues are open.'),
      textStep('Three.'),
    ],
    undefined,
    [
      {
        name: 'tracker',
        tools: {
          list_issues: serviceTool('list_issues', true, ran),
          create_issue: serviceTool('create_issue', false, ran),
        },
      },
      // Nothing in it reads, so the subagent isn't told about it at all.
      {name: 'mailer', tools: {send: serviceTool('send', false, ran)}},
    ],
  );

  await session.handle({type: 'session.message', text: 'how many issues?'});

  const childCall = model.doStreamCalls[1]!;
  assert.deepEqual(childCall.tools?.map(t => t.name).sort(), [
    'call_tool',
    'find_tools',
    'list_files',
    'read_file',
    'run_command',
    'search',
  ]);

  const childPrompt = JSON.stringify(childCall.prompt);
  assert.match(childPrompt, /# Tool catalog\\n- tracker: list_issues\\n/);
  assert.doesNotMatch(childPrompt, /create_issue|mailer/);

  // The read ran without a question; the write was never there to call.
  assert.deepEqual(ran, ['list_issues']);
  assert.equal(events.filter(e => e.type === 'approval.request').length, 0);
  assert.match(
    JSON.stringify(model.doStreamCalls[3]!.prompt),
    /No tool \\"create_issue\\" in tracker/,
  );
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
