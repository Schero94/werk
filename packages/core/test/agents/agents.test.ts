import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {mock, test} from 'node:test';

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
  assert.match(parentPrompt, /Don't start a new subagent on this work/);
  assert.equal(store.load('call-1')?.status, 'step-limit');
});

test('a subagent near its time limit is told to write its report, and finishes with one', async t => {
  // Only the clock is faked: the hard stop runs on a real timer, far off.
  mock.timers.enable({apis: ['Date']});
  t.after(() => mock.timers.reset());
  const store = new MemoryAgentStore();
  const {model, session} = setup(
    [
      spawn('call-1', {task: 'Map the auth code'}),
      callsStep(['list_files', {}, 'sub-1']),
      textStep('Partial: login is in auth.ts.'),
      textStep('Done.'),
    ],
    store,
    undefined,
    {timeoutMs: 60_000},
  );

  // The subagent's first step takes most of its time.
  const doStream = model.doStream.bind(model);
  let calls = 0;

  model.doStream = async opts => {
    if (++calls === 2) mock.timers.tick(50_000);

    return doStream(opts);
  };

  await session.handle({type: 'session.message', text: 'explore'});

  const warning = /Your time on this task is nearly up: about 10 seconds left/;
  assert.doesNotMatch(JSON.stringify(model.doStreamCalls[1]!.prompt), warning);
  assert.match(JSON.stringify(model.doStreamCalls[2]!.prompt), warning);

  // Ending on the warning is finishing: the report reaches the parent.
  assert.equal(store.load('call-1')?.status, 'completed');
  assert.equal(store.load('call-1')?.report, 'Partial: login is in auth.ts.');
  assert.match(
    JSON.stringify(model.doStreamCalls.at(-1)!.prompt),
    /Partial: login is in auth.ts\./,
  );
});

test('asking again for the work a stopped subagent was doing resumes it instead of starting over', async () => {
  const store = new MemoryAgentStore();
  const {model, events, session} = setup(
    [
      spawn('call-1', {description: 'Survey routes', task: 'List the routes'}),
      callsStep(['list_files', {}, 'sub-1']),
      callsStep(['list_files', {}, 'sub-2']),
      textStep('It stopped.'),
      // The same task, written a little differently, under another description.
      spawn('call-2', {
        description: 'Routes again',
        task: '  list the ROUTES. ',
      }),
      textStep('Routes: /login.'),
      textStep('Done.'),
    ],
    store,
    undefined,
    {maxSteps: 2},
  );

  await session.handle({type: 'session.message', text: 'routes?'});
  assert.equal(store.load('call-1')?.status, 'step-limit');
  await session.handle({type: 'session.message', text: 'try again'});

  // It carried on with what it had read, rather than a new subagent starting from nothing.
  const childPrompt = JSON.stringify(model.doStreamCalls[5]!.prompt);
  assert.match(childPrompt, /You were interrupted before you finished/);
  assert.match(childPrompt, /sub-2/);
  assert.doesNotMatch(childPrompt, /The main agent sent the task again/);
  assert.equal(store.load('call-2'), undefined);
  assert.equal(store.load('call-1')?.report, 'Routes: /login.');

  const started = events.filter(e => e.type === 'agent.started');
  assert.equal(
    started[1]?.type === 'agent.started' && started[1].resumed,
    true,
  );

  assert.match(
    JSON.stringify(model.doStreamCalls.at(-1)!.prompt),
    /This continued subagent call-1/,
  );
});

test('a stopped subagent asked again under the same description reads the new brief', async () => {
  const store = new MemoryAgentStore();
  const {model, session} = setup(
    [
      spawn('call-1', {description: 'Check config', task: 'Read the config'}),
      callsStep(['list_files', {}, 'sub-1']),
      textStep('It stopped.'),
      spawn('call-2', {
        description: 'Check config',
        task: 'Read the config, only the database part',
      }),
      textStep('db: postgres.'),
      textStep('Done.'),
    ],
    store,
    undefined,
    {maxSteps: 1},
  );

  await session.handle({type: 'session.message', text: 'config?'});
  await session.handle({type: 'session.message', text: 'again'});

  const childPrompt = JSON.stringify(model.doStreamCalls[4]!.prompt);
  assert.match(
    childPrompt,
    /The main agent sent the task again, now as:\\n\\nRead the config, only the database part/,
  );

  assert.equal(store.load('call-1')?.report, 'db: postgres.');
  assert.equal(store.load('call-2'), undefined);
});

test('a subagent that keeps stopping is continued twice, then asking again is refused', async () => {
  const store = new MemoryAgentStore();
  const ask = (id: string) =>
    spawn(id, {description: 'Audit', task: 'Audit everything'});

  const {model, session} = setup(
    [
      // Started, then continued twice: each run stops at its one step.
      ...[1, 2, 3].flatMap(n => [
        ask(`call-${n}`),
        callsStep(['list_files', {}, `sub-${n}`]),
        textStep('It stopped.'),
      ]),
      ask('call-4'),
      textStep('Done.'),
    ],
    store,
    undefined,
    {maxSteps: 1},
  );

  for (const text of ['audit', 'again', 'again', 'again'])
    await session.handle({type: 'session.message', text});

  // The fourth ask ran nothing: the parent's call, then its reply.
  assert.equal(model.doStreamCalls.length, 11);
  assert.equal(store.load('call-1')?.autoResumes, 2);
  assert.equal(store.load('call-4'), undefined);
  assert.match(
    JSON.stringify(model.doStreamCalls.at(-1)!.prompt),
    /continued 2 times; it won't be continued or started over again/,
  );
});

test('a subagent the user stopped is not continued by asking for the same work again', async () => {
  const store = new MemoryAgentStore();
  const {model, session} = setup(
    [
      spawn('call-1', {task: 'Look around'}),
      // The parent's call already under way when the turn is cancelled.
      textStep('(cut off)'),
      spawn('call-2', {task: 'Look around'}),
      textStep('Found it.'),
      textStep('Done.'),
    ],
    store,
  );

  // The user stops the turn while the subagent's first model call is running.
  const doStream = model.doStream.bind(model);
  let calls = 0;

  model.doStream = async opts => {
    const signal = opts.abortSignal;
    if (++calls === 2 && signal)
      await new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
        session.cancel();
      });

    return doStream(opts);
  };

  await session.handle({type: 'session.message', text: 'explore'});
  assert.equal(store.load('call-1')?.status, 'cancelled');
  await session.handle({type: 'session.message', text: 'explore'});

  // A new subagent started from the brief, rather than the stopped one carrying on.
  assert.equal(store.load('call-2')?.report, 'Found it.');
  assert.doesNotMatch(
    JSON.stringify(model.doStreamCalls[3]!.prompt),
    /You were interrupted/,
  );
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

test('a subagent cut off in its first model call is given its brief again when continued', async () => {
  const store = new MemoryAgentStore();
  const {model, session} = setup(
    [
      spawn('call-1', {task: 'Look around the repo'}),
      textStep('It ran out of time.'),
      spawn('call-2', {task: 'Look around the repo'}),
      textStep('Found auth.ts.'),
      textStep('Done.'),
    ],
    store,
    undefined,
    {timeoutMs: 50},
  );

  // Only the first subagent call outlasts the limit.
  const doStream = model.doStream.bind(model);
  let calls = 0;

  model.doStream = async opts => {
    const signal = opts.abortSignal;
    if (++calls === 2 && signal)
      await new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
      });

    return doStream(opts);
  };

  await session.handle({type: 'session.message', text: 'explore'});
  assert.deepEqual(store.load('call-1')?.history, []);
  await session.handle({type: 'session.message', text: 'again'});

  // The same subagent, continued, but with the brief it lost rather than "carry on" with nothing to carry on from.
  const childPrompt = JSON.stringify(model.doStreamCalls[3]!.prompt);
  assert.match(childPrompt, /Look around the repo/);
  assert.doesNotMatch(childPrompt, /You were interrupted/);
  assert.equal(store.load('call-1')?.report, 'Found auth.ts.');
  assert.equal(store.load('call-2'), undefined);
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
