import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';

import type {
  LanguageModelV4CallOptions,
  LanguageModelV4Prompt,
} from '@ai-sdk/provider';
import type {CoreEvent} from '@n8n-loop/protocol';
import type {ModelMessage} from 'ai';
import {simulateReadableStream} from 'ai';
import {MockLanguageModelV4} from 'ai/test';
import {z} from 'zod';

import {historyTool} from '../../src/control/capabilities/history-tool.ts';
import {
  defineTool,
  ok,
  toolFromDef,
} from '../../src/control/capabilities/tools/define-tool.ts';
import {builtinTools} from '../../src/control/capabilities/tools/registry.ts';
import {
  latestObservation,
  MEMORY_EVENT,
  type MemoryEvent,
  modelHarnessFor,
  ROLE,
  Session,
  type Tool,
} from '../../src/index.ts';
import {
  OBSERVER_SYSTEM,
  observe,
  parseOutput,
  REFLECTOR_SYSTEM,
  touchedFiles,
} from '../../src/intelligence/memory/index.ts';
import {
  callChunks,
  callsStep,
  tempSandbox,
  textChunks,
  textStep,
  usage,
} from '../helpers.ts';

/** A model reply of `text`, counted as `tokens` output tokens. */
const reply = (text: string, tokens = 5) => ({
  content: [{type: 'text' as const, text}],
  finishReason: {unified: 'stop' as const, raw: 'end_turn'},
  usage: {...usage, outputTokens: {total: tokens, text: tokens, reasoning: 0}},
  warnings: [],
});

type Reply = string | {text: string; tokens: number};

/** An Observer/Reflector model that answers with `replies` in turn and keeps what it was asked. */
function memoryModel(...replies: Reply[]) {
  const calls: LanguageModelV4CallOptions[] = [];
  const model = new MockLanguageModelV4({
    doGenerate: async options => {
      calls.push(options);
      const r = replies[Math.min(calls.length - 1, replies.length - 1)]!;

      return typeof r === 'string' ? reply(r) : reply(r.text, r.tokens);
    },
  });

  return {model, calls};
}

const systemOf = (o: LanguageModelV4CallOptions) => {
  const s = o.prompt.find(m => m.role === ROLE.system);

  return s?.role === ROLE.system ? s.content : '';
};

const userOf = (o: LanguageModelV4CallOptions) =>
  JSON.stringify(o.prompt.filter(m => m.role === ROLE.user));

const textOf = (prompt: LanguageModelV4Prompt) =>
  JSON.stringify(prompt.filter(m => m.role !== ROLE.system));

test('the Observer turns each turn into observations, and a turn after the cache expired resumes from them', async () => {
  const {dir, sandbox} = tempSandbox();
  writeFileSync(path.join(dir, 'a.txt'), 'alpha\n');
  const events: MemoryEvent[] = [];
  const observer = memoryModel(
    '<observations>\nDate: Oct 25, 2026\n* 🔴 (10:00) User asked to read a.txt\n  * -> it says alpha\n</observations>\n<current-task>\n- Primary: report what a.txt says\n</current-task>',
    '<observations>\n* 🔴 (10:20) User asked whether a.txt still says alpha\n</observations>',
  );

  const model = new MockLanguageModelV4({
    doStream: [
      callsStep(['read_file', {path: 'a.txt'}, 'c1']),
      textStep('Read it.'),
      callsStep(['read_history', {toolCallId: 'c1'}, 'c2']),
      textStep('Still alpha.'),
    ],
  });

  const session = new Session({
    model,
    // A cache that has always expired by the next turn, and no size too small, so every turn after an observation
    // resumes from it.
    contextWindow: 1_000_000,
    memory: {
      model: {model: observer.model},
      cacheTtlMs: -1,
      observeAtShare: 0,
      observeNewShare: 0,
    },
    onMemory: e => events.push(e),
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'read a.txt'});
  await session.settled();

  // The Observer is its own call, with its own prompt, reading a dated transcript of the turn.
  const first = observer.calls[0]!;
  assert.equal(systemOf(first), OBSERVER_SYSTEM);
  assert.match(userOf(first), /New Message History to Observe/);
  assert.match(userOf(first), /Date: /);
  assert.match(userOf(first), /read a\.txt/);
  assert.match(userOf(first), /Result of read_file \(c1\)[^"]*alpha/);
  assert.doesNotMatch(userOf(first), /Previous Observations/);
  const found = latestObservation(session.history);
  assert.equal(found?.observation.covers, session.history.length);
  assert.match(found?.observation.observations ?? '', /it says alpha/);
  assert.match(found?.observation.currentTask ?? '', /report what a\.txt says/);
  assert.deepEqual(Object.keys(found?.observation.files ?? {}), ['a.txt']);

  writeFileSync(path.join(dir, 'a.txt'), 'changed\n');
  await session.handle({type: 'session.message', text: 'is it still alpha?'});

  // Resumed: one user message carrying the observations, the current task and the full context; not the earlier turn.
  const resumed = model.doStreamCalls[2]!.prompt.filter(
    m => m.role !== 'system',
  );

  assert.equal(resumed.length, 1);
  assert.match(textOf(resumed), /<observations>[^"]*it says alpha/);
  assert.match(textOf(resumed), /<current-task>/);
  assert.match(
    textOf(resumed),
    /changed since the observations were written[^"]*a\.txt/,
  );

  assert.doesNotMatch(textOf(resumed), /"toolCallId":"c1"/);
  // The history itself is whole, and read_history gives back what the observations left out.
  assert.match(JSON.stringify(session.history), /"toolCallId":"c1"/);
  assert.match(
    textOf(model.doStreamCalls[3]!.prompt),
    /Result of read_file \(c1\)[^"]*alpha/,
  );

  // Later calls in the resumed turn keep the same prefix, so it stays cached.
  assert.deepEqual(
    model.doStreamCalls[3]!.prompt.slice(0, 2),
    model.doStreamCalls[2]!.prompt.slice(0, 2),
  );

  await session.settled();
  // The next observation reads the log so far and only what's new, and appends to the log.
  const second = observer.calls[1]!;
  assert.match(userOf(second), /Previous Observations[^"]*it says alpha/);
  assert.match(userOf(second), /is it still alpha/);
  assert.doesNotMatch(userOf(second), /Read it\./);
  const log = latestObservation(session.history)?.observation;
  assert.match(log?.observations ?? '', /it says alpha[\s\S]*still says alpha/);
  // A newer Observer reply without a current task keeps the last one.
  assert.match(log?.currentTask ?? '', /report what a\.txt says/);
  assert.deepEqual(
    events.map(e => e.type),
    [MEMORY_EVENT.observed, MEMORY_EVENT.resumed, MEMORY_EVENT.observed],
  );
});

test("the Reflector rewrites the log once it takes more than 15% of the model's context window", async () => {
  const {sandbox} = tempSandbox();
  const memory = memoryModel(
    {
      text: '<observations>\n* 🔴 (10:00) a long, detailed observation of everything\n</observations>',
      tokens: 70_000,
    },
    {
      text: '<observations>\n* 🔴 User asked things\n</observations>',
      tokens: 10,
    },
  );

  const session = new Session({
    model: new MockLanguageModelV4({doStream: [textStep('Hi.')]}),
    // 15% of 100K tokens: the 70K-token log is over.
    contextWindow: 100_000,
    memory: {model: {model: memory.model}, observeAtShare: 0},
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'hello'});
  await session.settled();
  assert.equal(systemOf(memory.calls[1]!), REFLECTOR_SYSTEM);
  assert.match(userOf(memory.calls[1]!), /a long, detailed observation/);
  const log = latestObservation(session.history)?.observation;
  assert.equal(log?.observations, '* 🔴 User asked things');
  assert.equal(log?.tokens, 10);
});

test("a log within 15% of the context window isn't reflected", async () => {
  for (const contextWindow of [200_000]) {
    const {sandbox} = tempSandbox();
    const memory = memoryModel({
      text: '<observations>\n* 🔴 a\n</observations>',
      tokens: 25_000,
    });

    const session = new Session({
      model: new MockLanguageModelV4({doStream: [textStep('Hi.')]}),
      ...(contextWindow && {contextWindow}),
      memory: {model: {model: memory.model}, observeAtShare: 0},
      sandbox,
      onEvent: () => {},
    });

    await session.handle({type: 'session.message', text: 'hello'});
    await session.settled();
    assert.equal(memory.calls.length, 1);
  }
});

test("after the first observation, a turn observes again only once what's new takes 10% of the window", async () => {
  const {sandbox} = tempSandbox();
  const memory = memoryModel('<observations>\n* 🔴 notes\n</observations>');
  const session = new Session({
    model: new MockLanguageModelV4({
      doStream: [textStep('One.'), textStep('Two.'), textStep('Three.')],
    }),
    // 10% of 10K: about 1K tokens, or 3.5K characters, of new messages.
    contextWindow: 10_000,
    memory: {model: {model: memory.model}, observeAtShare: 0},
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'first'});
  await session.settled();
  assert.equal(memory.calls.length, 1);
  await session.handle({
    type: 'session.message',
    text: 'a short second message',
  });

  await session.settled();
  assert.equal(memory.calls.length, 1);
  await session.handle({type: 'session.message', text: 'x'.repeat(10_000)});
  await session.settled();
  assert.equal(memory.calls.length, 2);
  // The second observation covers both turns since the first.
  assert.match(userOf(memory.calls[1]!), /a short second message/);
});

test('a turn within 5 minutes of the last call keeps the whole history', async () => {
  const {sandbox} = tempSandbox();
  const memory = memoryModel('<observations>\n* 🔴 notes\n</observations>');
  const model = new MockLanguageModelV4({
    doStream: [textStep('One.'), textStep('Two.')],
  });

  const session = new Session({
    model,
    contextWindow: 1_000_000,
    memory: {model: {model: memory.model}, observeAtShare: 0},
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'first'});
  await session.settled();
  await session.handle({type: 'session.message', text: 'second'});
  const second = model.doStreamCalls[1]!.prompt.filter(
    m => m.role !== 'system',
  );

  assert.doesNotMatch(textOf(second), /<observations>/);
  assert.match(textOf(second), /first/);
  await session.settled();
});

test('after the cache expired, a conversation under 20% of the window is sent whole, not resumed', async () => {
  for (const [contextWindow, resumed] of [
    [1_000_000, false],
    // About 5K tokens of message: over 20% of this one.
    [20_000, true],
  ] as const) {
    const {sandbox} = tempSandbox();
    const memory = memoryModel(
      '<observations>\n* 🔴 notes\n</observations>',
      '<observations>\n* 🔴 more\n</observations>',
    );

    const model = new MockLanguageModelV4({
      doStream: [textStep('One.'), textStep('Two.')],
    });

    const session = new Session({
      model,
      contextWindow,
      memory: {model: {model: memory.model}, cacheTtlMs: -1},
      sandbox,
      onEvent: () => {},
    });

    await session.handle({
      type: 'session.message',
      text: `first ${'x'.repeat(20_000)}`,
    });

    await session.settled();
    await session.handle({type: 'session.message', text: 'second'});
    await session.settled();
    const second = textOf(model.doStreamCalls[1]!.prompt);
    assert.equal(
      /<observations>/.test(second),
      resumed,
      `window ${contextWindow}`,
    );
  }
});

test('a resume waits for the observation still being written, rather than use the one before', async () => {
  const {sandbox} = tempSandbox();
  const memory = memoryModel(
    '<observations>\n* 🔴 old log\n</observations>',
    '<observations>\n* 🔴 new log\n</observations>',
  );

  const model = new MockLanguageModelV4({
    doStream: [textStep('One.'), textStep('Two.'), textStep('Three.')],
  });

  const session = new Session({
    model,
    contextWindow: 1_000_000,
    memory: {
      model: {model: memory.model},
      cacheTtlMs: -1,
      observeAtShare: 0,
      observeNewShare: 0,
    },
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'first'});
  await session.settled();
  await session.handle({type: 'session.message', text: 'second'});
  // No settled(): the second observation is still being written as the third turn starts.
  await session.handle({type: 'session.message', text: 'third'});
  assert.match(textOf(model.doStreamCalls[2]!.prompt), /new log/);
  await session.settled();
});

/** A user message of about 100K tokens, too big for a 50K window. */
const HUGE = `please read this: ${'x'.repeat(400_000)}`;

test('a history over the context window continues from observations, even while the cache is warm', async () => {
  const {sandbox} = tempSandbox();
  const memory = memoryModel(
    '<observations>\n* 🔴 User pasted a huge text\n</observations>',
  );

  const first = new Session({
    model: new MockLanguageModelV4({doStream: [textStep('Got it.')]}),
    memory: {model: {model: memory.model}},
    sandbox,
    onEvent: () => {},
  });

  await first.handle({type: 'session.message', text: HUGE});
  await first.settled();

  // The user lowers the window: the thread's session is rebuilt with it.
  const events: CoreEvent[] = [];
  const model = new MockLanguageModelV4({doStream: [textStep('Sure.')]});
  const session = new Session({
    model,
    history: [...first.history],
    contextWindow: 50_000,
    memory: {model: {model: memory.model}},
    sandbox,
    onEvent: e => events.push(e),
  });

  await session.handle({type: 'session.message', text: 'what next?'});
  await session.settled();

  const sent = textOf(model.doStreamCalls[0]!.prompt);
  assert.match(sent, /<observations>[^"]*huge text/);
  assert.doesNotMatch(sent, /xxxx/);
  assert.ok(
    events.some(
      e =>
        e.type === 'memory.updated' &&
        e.phase === 'resumed' &&
        e.reason === 'limit',
    ),
  );

  assert.ok(
    events.some(e => e.type === 'turn.finished' && e.status === 'completed'),
  );
});

/** A text reply to a request the provider measured at `inputTokens`. */
const measuredStep = (text: string, inputTokens: number) => ({
  stream: simulateReadableStream({
    chunks: textChunks(text).map(c =>
      c.type === 'finish'
        ? {
            ...c,
            usage: {
              ...usage,
              inputTokens: {
                total: inputTokens,
                noCache: inputTokens,
                cacheRead: 0,
                cacheWrite: 0,
              },
            },
          }
        : c,
    ),
  }),
});

test('a history past 60% of the window starts the next turn from observations, even while the cache is warm', async () => {
  for (const [measured, resumed] of [
    // 70% of the window: the turn would be told to observe at its first step.
    [35_000, true],
    // 30%: worth observing, but sent whole while the cache is warm.
    [15_000, false],
  ] as const) {
    const {sandbox} = tempSandbox();
    const memory = memoryModel(
      '<observations>\n* 🔴 User pasted a long text\n</observations>',
    );

    const events: CoreEvent[] = [];
    const model = new MockLanguageModelV4({
      doStream: [measuredStep('Got it.', measured), textStep('Sure.')],
    });

    const session = new Session({
      model,
      contextWindow: 50_000,
      memory: {model: {model: memory.model}},
      sandbox,
      onEvent: e => events.push(e),
    });

    await session.handle({
      type: 'session.message',
      text: `please read this: ${'x'.repeat(measured * 4)}`,
    });

    await session.settled();
    assert.ok(latestObservation(session.history), `${measured}: observed`);

    await session.handle({type: 'session.message', text: 'what next?'});
    await session.settled();

    const sent = textOf(model.doStreamCalls[1]!.prompt);
    assert.equal(
      /<observations>[^"]*long text/.test(sent),
      resumed,
      `${measured}`,
    );

    assert.equal(/xxxx/.test(sent), !resumed, `${measured}`);
    assert.equal(
      events.some(
        e =>
          e.type === 'memory.updated' &&
          e.phase === 'resumed' &&
          e.reason === 'limit',
      ),
      resumed,
    );
  }
});

test("a history over the context window with no observations yet is condensed before the turn's first call", async () => {
  const {sandbox} = tempSandbox();
  const first = new Session({
    model: new MockLanguageModelV4({doStream: [textStep('Got it.')]}),
    memory: false,
    sandbox,
    onEvent: () => {},
  });

  await first.handle({type: 'session.message', text: HUGE});

  const memory = memoryModel(
    '<observations>\n* 🔴 User pasted a huge text\n</observations>',
  );

  const phases: string[] = [];
  const model = new MockLanguageModelV4({doStream: [textStep('Continuing.')]});
  const session = new Session({
    model,
    history: [...first.history],
    contextWindow: 50_000,
    // Never observed after a turn: past 100% of the window, only a full one is.
    memory: {model: {model: memory.model}, observeAtShare: 1},
    sandbox,
    onEvent: e => e.type === 'memory.updated' && phases.push(e.phase),
  });

  const result = await session.run('continue');

  assert.equal(result.status, 'completed');
  assert.deepEqual(phases, ['observing', 'observed', 'resumed']);
  // The observation covers the earlier turn, not the message that continues.
  assert.doesNotMatch(userOf(memory.calls[0]!), /continue"/);
  assert.match(
    textOf(model.doStreamCalls[0]!.prompt),
    /<observations>[^"]*huge text/,
  );

  assert.doesNotMatch(textOf(model.doStreamCalls[0]!.prompt), /xxxx/);
});

test("a request over the context window isn't sent: the turn stops as context-full, and observations are written", async () => {
  const {sandbox} = tempSandbox();
  const memory = memoryModel(
    '<observations>\n* 🔴 User pasted a huge text\n</observations>',
  );

  const events: CoreEvent[] = [];
  const model = new MockLanguageModelV4({doStream: [textStep('unused')]});
  const session = new Session({
    model,
    contextWindow: 50_000,
    // Too short to observe normally; a full window is observed anyway, so the next turn can continue.
    // Never observed after a turn: past 100% of the window, only a full one is.
    memory: {model: {model: memory.model}, observeAtShare: 1},
    sandbox,
    onEvent: e => events.push(e),
  });

  const result = await session.run(HUGE);
  await session.settled();

  assert.equal(model.doStreamCalls.length, 0);
  assert.equal(result.status, 'context-full');
  assert.match(
    result.error ?? '',
    /needs about \d+ tokens, and the window is 50000/,
  );

  assert.equal(memory.calls.length, 1);
  assert.ok(latestObservation(session.history));
});

/** Tools for a long turn: `dump` returns `size` characters, `ping` takes a moment. */
function longTurnTools(size: number): Record<string, Tool> {
  return {
    dump: toolFromDef(
      defineTool({
        description: 'dumps',
        schema: z.object({}),
        run: async () => ok('y'.repeat(size), 'dumped'),
      }),
    ),
    ping: toolFromDef(
      defineTool({
        description: 'pings',
        schema: z.object({}),
        run: async () => {
          await new Promise(r => setTimeout(r, 30));

          return ok('pong', 'pinged');
        },
      }),
    ),
  };
}

test('a turn nearly filling the window waits for observations of its steps and continues from them', async () => {
  const {sandbox} = tempSandbox();
  const memory = memoryModel(
    '<observations>\n* 🔴 Agent dumped the build log; it ends in yes\n</observations>',
  );

  const events: CoreEvent[] = [];
  const model = new MockLanguageModelV4({
    doStream: [
      callsStep(['dump', {}, 'c1']),
      callsStep(['ping', {}, 'c2']),
      textStep('Done.'),
    ],
  });

  const session = new Session({
    model,
    // About 48K tokens of output in a 50K window: past the 90% where the turn waits.
    tools: longTurnTools(192_000),
    contextWindow: 50_000,
    // Never observed after a turn: past 100% of the window, only a full one is.
    memory: {model: {model: memory.model}, observeAtShare: 1},
    sandbox,
    onEvent: e => events.push(e),
  });

  const result = await session.run('do the big thing');
  await session.settled();

  assert.equal(result.status, 'completed');
  // The Observer read the turn so far: the request and the dump.
  assert.match(
    userOf(memory.calls[0]!),
    /do the big thing[\s\S]*Result of dump \(c1\)/,
  );

  const second = textOf(model.doStreamCalls[1]!.prompt);
  assert.match(second, /<observations>[^"]*build log/);
  assert.match(second, /partway through the user's request/);
  assert.match(second, /do the big thing/);
  assert.doesNotMatch(second, /yyyy/);
  assert.doesNotMatch(second, /"toolCallId":"c1"/);
  // Later calls keep the same prefix and add the steps since.
  const third = model.doStreamCalls[2]!.prompt;
  assert.deepEqual(
    third.slice(0, 2),
    model.doStreamCalls[1]!.prompt.slice(0, 2),
  );

  assert.match(textOf(third), /"toolCallId":"c2"/);
  // The history is whole.
  assert.match(JSON.stringify(session.history), /yyyy/);
  assert.ok(
    events.some(
      e => e.type === 'memory.updated' && e.phase === 'resumed' && e.midTurn,
    ),
  );
});

test('past 60% of the window a turn observes in the background, and swaps in the result while keeping later steps', async () => {
  const {sandbox} = tempSandbox();
  const memory = memoryModel(
    '<observations>\n* 🔴 Agent dumped the build log\n</observations>',
  );

  const model = new MockLanguageModelV4({
    doStream: [
      callsStep(['dump', {}, 'c1']),
      callsStep(['ping', {}, 'c2']),
      textStep('Done.'),
    ],
  });

  const session = new Session({
    model,
    // About 35K tokens of output in a 50K window: past 60%, short of 90%.
    tools: longTurnTools(140_000),
    contextWindow: 50_000,
    // Never observed after a turn: past 100% of the window, only a full one is.
    memory: {model: {model: memory.model}, observeAtShare: 1},
    sandbox,
    onEvent: () => {},
  });

  await session.run('do the big thing');
  await session.settled();

  // The call right after the dump didn't wait: it still had everything.
  assert.match(textOf(model.doStreamCalls[1]!.prompt), /yyyy/);
  // The observation covers up to the dump; the ping step after it is still sent as it was.
  const third = textOf(model.doStreamCalls[2]!.prompt);
  assert.match(third, /<observations>[^"]*build log/);
  assert.doesNotMatch(third, /yyyy/);
  assert.match(third, /"toolCallId":"c2"/);
  assert.equal(latestObservation(session.history)?.observation.covers, 3);
});

test('with memory off there are no observations and no read_history', async () => {
  const {sandbox} = tempSandbox();
  const model = new MockLanguageModelV4({
    doStream: [textStep('Hi.')],
    doGenerate: reply('unused'),
  });

  const session = new Session({
    model,
    memory: false,
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'hello'});
  await session.settled();
  assert.equal(model.doGenerateCalls.length, 0);
  assert.ok(
    !model.doStreamCalls[0]!.tools?.some(t => t.name === 'read_history'),
  );
});

test("short threads aren't observed", async () => {
  const {sandbox} = tempSandbox();
  const memory = memoryModel('unused');
  const model = new MockLanguageModelV4({doStream: [textStep('Hi.')]});
  const session = new Session({
    model,
    contextWindow: 1_000_000,
    memory: {model: {model: memory.model}},
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'hello'});
  await session.settled();
  assert.equal(memory.calls.length, 0);
  assert.ok(
    model.doStreamCalls[0]!.tools?.some(t => t.name === 'read_history'),
  );
});

test('Observer replies are split into observations, current task and suggested response', () => {
  assert.deepEqual(
    parseOutput(
      '<observations>\n* 🔴 a\n</observations>\n\n<current-task>\nfix b\n</current-task>\n<suggested-response>\nask c\n</suggested-response>',
    ),
    {
      observations: '* 🔴 a',
      currentTask: 'fix b',
      suggestedResponse: 'ask c',
      durable: [],
    },
  );

  // Without tags, the reply is the observations.
  assert.deepEqual(parseOutput('* 🔴 a'), {
    observations: '* 🔴 a',
    durable: [],
  });
});

test("the files observations rely on come from each tool's own files hook, whatever the tool is called", () => {
  const opens = toolFromDef(
    defineTool({
      description: 'opens a file',
      schema: z.object({target: z.string()}),
      files: ({target}) => [target],
      run: async () => ok('', ''),
    }),
  );

  const call = (toolName: string, input: object, id: string) => ({
    role: 'assistant' as const,
    content: [{type: 'tool-call' as const, toolCallId: id, toolName, input}],
  });

  const tools: Record<string, Tool> = {
    open_it: opens,
    run_command: builtinTools.run_command!,
  };

  const files = touchedFiles(
    [
      call('open_it', {target: 'b.ts'}, '1'),
      call('run_command', {command: 'cat c.ts'}, '2'),
      call('open_it', {target: 'a.ts'}, '3'),
      call('open_it', {target: 'b.ts'}, '4'),
      call('open_it', {wrong: 1}, '5'),
    ],
    name => tools[name]?.spec,
  );

  assert.deepEqual(files, ['a.ts', 'b.ts']);
});

test('read_history pages through a tool result longer than one read', async () => {
  const big = `${'a'.repeat(30_000)}${'b'.repeat(10_000)}`;
  const history = [
    {role: 'user' as const, content: 'go'},
    {
      role: 'assistant' as const,
      content: [
        {
          type: 'tool-call' as const,
          toolCallId: 'c1',
          toolName: 'x',
          input: {},
        },
      ],
    },
    {
      role: 'tool' as const,
      content: [
        {
          type: 'tool-result' as const,
          toolCallId: 'c1',
          toolName: 'x',
          output: {type: 'text' as const, value: big},
        },
      ],
    },
  ];

  const tool = historyTool(() => history);
  const run = (input: object) => tool.run(input, {} as never);
  const first = await run({toolCallId: 'c1'});
  const next = Number(/offset (\d+)\]$/.exec(first.output)?.[1]);
  assert.equal(next, 30_000);
  const second = await run({toolCallId: 'c1', offset: next});
  assert.match(second.output, /b{10000}$/);
  assert.doesNotMatch(second.output, /more characters/);
  assert.equal((await run({toolCallId: 'c1', offset: 999_999})).ok, false);
});

test("Anthropic's system prompt and tools get an hour-long cache point of their own", async () => {
  const {sandbox} = tempSandbox();
  const harness = modelHarnessFor({
    adapter: 'anthropic',
    providerId: 'anthropic',
    modelId: 'claude-x',
  });

  const model = new MockLanguageModelV4({doStream: [textStep('Hi.')]});
  const session = new Session({
    model,
    modelHarness: harness,
    memory: false,
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'hello'});
  const system = model.doStreamCalls[0]!.prompt[0]!;
  assert.equal(system.role, 'system');
  assert.deepEqual(system.providerOptions?.anthropic?.cacheControl, {
    type: 'ephemeral',
    ttl: '1h',
  });
});

/** Earlier turns of about 2K characters each, for a session to start from. */
function pastTurns(n: number) {
  return Array.from({length: n}, (_, i) => [
    {role: ROLE.user, content: `turn ${i}: ${'y'.repeat(2_000)}`},
    {
      role: ROLE.assistant,
      content: [{type: 'text' as const, text: `done ${i}`}],
    },
  ]).flat() as never[];
}

test("messages too big for the Observer's own window are observed in batches, each on top of the log so far", async () => {
  const {sandbox} = tempSandbox();
  const memory = memoryModel('<observations>\n* 🔴 a turn\n</observations>');
  const session = new Session({
    model: new MockLanguageModelV4({doStream: [textStep('Ok.')]}),
    history: pastTurns(3),
    // The thread's model reads a million tokens; the Observer only 1.2K, so one turn per call.
    contextWindow: 1_000_000,
    memory: {
      model: {model: memory.model, contextWindow: 1_200},
      observeAtShare: 0,
    },
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'next'});
  await session.settled();
  assert.ok(memory.calls.length >= 3, `${memory.calls.length} calls`);
  assert.doesNotMatch(userOf(memory.calls[0]!), /Previous Observations/);
  assert.doesNotMatch(userOf(memory.calls[0]!), /turn 2:/);
  assert.match(userOf(memory.calls[1]!), /Previous Observations/);
  assert.equal(
    latestObservation(session.history)?.observation.covers,
    session.history.length,
  );
});

test('after a turn, a backlog takes at most 5 Observer calls; the rest waits for the next observation', async () => {
  const {sandbox} = tempSandbox();
  const memory = memoryModel('<observations>\n* 🔴 a turn\n</observations>');
  const session = new Session({
    model: new MockLanguageModelV4({doStream: [textStep('Ok.')]}),
    history: pastTurns(8),
    contextWindow: 1_000_000,
    memory: {
      model: {model: memory.model, contextWindow: 1_200},
      observeAtShare: 0,
    },
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'next'});
  await session.settled();
  assert.equal(memory.calls.length, 5);
  const covers = latestObservation(session.history)?.observation.covers ?? 0;
  assert.ok(covers > 0 && covers < session.history.length);
  // It ends where a turn does, so a resume can start there.
  assert.equal(session.history[covers]?.role, ROLE.user);
});

test("the Reflector runs at 15% of the Observer's window when that's smaller, rewriting what it can read", async () => {
  const {sandbox} = tempSandbox();
  const block = (name: string) => `* 🔴 ${name} ${'z'.repeat(500)}`;
  const memory = memoryModel(
    {
      text: `<observations>\n${block('older')}\n\n${block('newer')}\n</observations>`,
      tokens: 65_000,
    },
    {text: '<observations>\n* 🔴 older, shortly\n</observations>', tokens: 10},
  );

  const session = new Session({
    model: new MockLanguageModelV4({doStream: [textStep('Hi.')]}),
    contextWindow: 1_000_000,
    memory: {
      model: {model: memory.model, contextWindow: 100_000},
      observeAtShare: 0,
    },
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'hello'});
  await session.settled();
  // 65K is over 15% of 100K, and too much to read whole: the older part is rewritten, the newer kept.
  assert.equal(systemOf(memory.calls[1]!), REFLECTOR_SYSTEM);
  assert.match(userOf(memory.calls[1]!), /older/);
  assert.doesNotMatch(userOf(memory.calls[1]!), /newer/);
  const log = latestObservation(session.history)?.observation;
  assert.equal(log?.reflected, true);
  assert.match(log?.observations ?? '', /^\* 🔴 older, shortly\n\n\* 🔴 newer/);
  assert.ok((log?.tokens ?? 0) < 65_000);
});

test('a thread continued on another model resumes from observations, however soon', async () => {
  for (const [modelId, resumed] of [
    ['openai/gpt-5', true],
    ['anthropic/claude-sonnet-4-5', false],
  ] as const) {
    const {sandbox} = tempSandbox();
    const memory = memoryModel('<observations>\n* 🔴 notes\n</observations>');
    const first = new Session({
      model: new MockLanguageModelV4({doStream: [textStep('One.')]}),
      modelId: 'anthropic/claude-sonnet-4-5',
      contextWindow: 20_000,
      memory: {model: {model: memory.model}},
      sandbox,
      onEvent: () => {},
    });

    await first.handle({
      type: 'session.message',
      text: `first ${'x'.repeat(20_000)}`,
    });

    await first.settled();
    assert.equal(
      latestObservation(first.history)?.observation.cacheModel,
      'anthropic/claude-sonnet-4-5',
    );

    // Switching the thread's model rebuilds its session; well within the 5 minutes the old cache lasts.
    const model = new MockLanguageModelV4({
      doStream: [textStep('Two.'), textStep('Three.')],
    });

    const session = new Session({
      model,
      modelId,
      history: [...first.history],
      contextWindow: 20_000,
      memory: {model: {model: memory.model}},
      sandbox,
      onEvent: () => {},
    });

    await session.handle({type: 'session.message', text: 'second'});
    await session.settled();
    assert.equal(
      /<observations>/.test(textOf(model.doStreamCalls[0]!.prompt)),
      resumed,
      modelId,
    );

    // Once the new model has been called, its own cache counts again.
    await session.handle({type: 'session.message', text: 'third'});
    await session.settled();
    if (resumed)
      assert.doesNotMatch(textOf(model.doStreamCalls[1]!.prompt), /first x/);
  }
});

test("the log's size leaves out reasoning, estimated from the text when the provider doesn't tell them apart", async () => {
  const text = '<observations>\n* 🔴 short\n</observations>';

  for (const [details, expected] of [
    [{total: 900, text: undefined, reasoning: 880}, 20],
    [
      {total: 900, text: undefined, reasoning: undefined},
      Math.ceil('* 🔴 short'.length / 3.5),
    ],
  ] as const) {
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        ...reply(text),
        usage: {...usage, outputTokens: details},
      }),
    });

    const result = await observe({
      memory: {model},
      messages: [{role: ROLE.user, content: 'hi'}],
    });

    assert.ok(result.tokens <= expected + 20, `${result.tokens} tokens`);
    assert.ok(result.tokens < 900);
  }
});

test("the log's size counts the observations only, not the reply's other sections", async () => {
  const notes = `<observations>\n* 🔴 ${'n'.repeat(400)}\n</observations>`;
  const others = `<current-task>\n${'t'.repeat(200)}\n</current-task>\n<durable>\n- [project] ${'d'.repeat(200)}\n</durable>`;
  const memory = memoryModel({text: `${notes}\n${others}`, tokens: 1_000});
  const result = await observe({
    memory: {model: memory.model},
    messages: [{role: ROLE.user, content: 'hi'}],
  });

  // About half the reply is observations.
  assert.ok(result.tokens > 400 && result.tokens < 600, `${result.tokens}`);
});

/** A log of `names.length` blocks of `each` tokens, as an earlier observation left it. */
const logOf = (names: string[], each: number) => ({
  observations: names.map(n => `* 🔴 ${n} ${'z'.repeat(500)}`).join('\n\n'),
  tokens: names.length * each,
});

test('the Reflector rewrites the older observations to a size it is given, and the newest stay as written', async () => {
  const memory = memoryModel(
    {text: '<observations>\n* 🔴 fresh\n</observations>', tokens: 100},
    {
      text: '<observations>\n* 🔴 early work, shortly\n</observations>',
      tokens: 3_000,
    },
  );

  const result = await observe({
    memory: {model: memory.model},
    // Under its size until this observation adds to it.
    previous: logOf(['first', 'second', 'third', 'fourth'], 2_500),
    messages: [{role: ROLE.user, content: 'hi'}],
    reflectAboveTokens: 10_000,
    reflectToTokens: 9_000,
  });

  assert.equal(memory.calls.length, 2);
  const asked = userOf(memory.calls[1]!);
  assert.equal(systemOf(memory.calls[1]!), REFLECTOR_SYSTEM);
  // A third of 9K is kept: the newest block and what was just observed.
  assert.match(asked, /first[^"]*second[^"]*third/);
  assert.doesNotMatch(asked, /fourth|fresh/);
  // 7.5K tokens to rewrite, and 6.4K left of the 9K for them.
  assert.match(asked, /at about 70% of their current length/);
  assert.match(asked, /most recent ones are kept as they are/);
  assert.equal(result.reflected, true);
  assert.match(
    result.observations,
    /^\* 🔴 early work, shortly\n\n\* 🔴 fourth z+\n\n\* 🔴 fresh$/,
  );

  // The rewrite's 3K, and about 2.6K kept.
  assert.ok(result.tokens > 5_400 && result.tokens < 5_800, `${result.tokens}`);
});

test('a log already over its size is rewritten before the new messages are observed', async () => {
  const memory = memoryModel(
    {
      text: '<observations>\n* 🔴 all of it, shortly\n</observations>',
      tokens: 2_000,
    },
    {text: '<observations>\n* 🔴 fresh\n</observations>', tokens: 100},
  );

  const result = await observe({
    memory: {model: memory.model},
    previous: logOf(['first', 'second'], 20_000),
    messages: [{role: ROLE.user, content: 'hi'}],
    reflectAboveTokens: 10_000,
    reflectToTokens: 6_000,
  });

  assert.deepEqual(memory.calls.map(systemOf), [
    REFLECTOR_SYSTEM,
    OBSERVER_SYSTEM,
  ]);

  // The Observer reads the shorter log, not the one it was handed.
  assert.match(userOf(memory.calls[1]!), /all of it, shortly/);
  assert.doesNotMatch(userOf(memory.calls[1]!), /zzzz/);
  // Never asked to cut to less than a fifth in one go.
  assert.match(
    userOf(memory.calls[0]!),
    /at about 20% of their current length/,
  );

  assert.equal(result.observations, '* 🔴 all of it, shortly\n\n* 🔴 fresh');
  assert.equal(result.tokens, 2_100);
});

test("a log the Reflector doesn't make shorter is kept, and it isn't asked twice in one observation", async () => {
  const memory = memoryModel(
    {text: '<observations>\n* 🔴 no shorter\n</observations>', tokens: 50_000},
    {text: '<observations>\n* 🔴 fresh\n</observations>', tokens: 100},
  );

  const previous = logOf(['first', 'second'], 20_000);
  const result = await observe({
    memory: {model: memory.model},
    previous,
    messages: [{role: ROLE.user, content: 'hi'}],
    reflectAboveTokens: 10_000,
    reflectToTokens: 6_000,
  });

  assert.equal(memory.calls.length, 2);
  assert.equal(result.reflected, false);
  assert.equal(result.observations, `${previous.observations}\n\n* 🔴 fresh`);
});

test('the working set is replaced when the Observer writes one, kept when it leaves it out, and never the Reflector’s', async () => {
  const observed = (workingSet?: string) =>
    `<observations>\n* 🔴 a step\n</observations>${workingSet ? `\n<working-set>\n${workingSet}\n</working-set>` : ''}`;

  const run = async (
    replies: Reply[],
    previous: Parameters<typeof observe>[0]['previous'],
    limits: Partial<Parameters<typeof observe>[0]> = {},
  ) => {
    const memory = memoryModel(...replies);
    const result = await observe({
      memory: {model: memory.model},
      previous,
      messages: [{role: ROLE.user, content: 'hi'}],
      ...limits,
    });

    return {result, calls: memory.calls};
  };

  const first = await run([observed('Plan\n- [ ] 1A')], undefined);
  assert.equal(first.result.workingSet, 'Plan\n- [ ] 1A');
  // The Observer is shown the current one, and a reply without one leaves it as it is.
  const kept = await run([observed()], first.result);
  assert.match(userOf(kept.calls[0]!), /Current Working Set[^"]*- \[ \] 1A/);
  assert.equal(kept.result.workingSet, 'Plan\n- [ ] 1A');
  const replaced = await run([observed('Plan\n- [x] 1A')], kept.result);
  assert.equal(replaced.result.workingSet, 'Plan\n- [x] 1A');
  // One too big to carry in every request is dropped for the one before.
  const tooBig = await run([observed('x'.repeat(4_000))], replaced.result, {
    workingSetTokens: 1_000,
  });

  assert.equal(tooBig.result.workingSet, 'Plan\n- [x] 1A');
  // The Reflector isn't shown it, and whatever it writes in its place is ignored.
  const reflected = await run(
    [
      {text: observed(), tokens: 20_000},
      {
        text: '<observations>\n* 🔴 shortly\n</observations>\n<working-set>\nnone\n</working-set>',
        tokens: 10,
      },
    ],
    replaced.result,
    {reflectAboveTokens: 10_000},
  );

  assert.equal(reflected.result.reflected, true);
  assert.doesNotMatch(userOf(reflected.calls[1]!), /1A/);
  assert.equal(reflected.result.workingSet, 'Plan\n- [x] 1A');
});

test('a backlog bigger than the batch size is observed in several calls, and a failed later call keeps the earlier ones', async () => {
  const messages = ['one', 'two', 'three'].map(word => ({
    role: ROLE.user,
    content: `${word} ${'x'.repeat(4_000)}`,
  }));

  const batched = memoryModel('<observations>\n* 🔴 a batch\n</observations>');
  const all = await observe({
    memory: {model: batched.model},
    messages,
    batchTokens: 1_500,
  });

  assert.equal(batched.calls.length, 3);
  assert.equal(all.count, 3);

  let calls = 0;
  const failing = new MockLanguageModelV4({
    doGenerate: async () => {
      if (++calls > 1) throw new Error('overloaded');

      return reply('<observations>\n* 🔴 the first\n</observations>');
    },
  });

  const partial = await observe({
    memory: {model: failing},
    messages,
    batchTokens: 1_500,
  });

  assert.equal(partial.count, 1);
  assert.equal(partial.observations, '* 🔴 the first');
  await assert.rejects(
    observe({memory: {model: failing}, messages, batchTokens: 1_500}),
    /overloaded/,
  );
});

test('an observation is kept when messages it covers were replaced by copies meanwhile', async () => {
  const {sandbox} = tempSandbox();
  let release!: () => void;
  const gate = new Promise<void>(r => (release = r));
  const observer = new MockLanguageModelV4({
    doGenerate: async () => {
      await gate;

      return reply('<observations>\n* 🔴 User said hello\n</observations>');
    },
  });

  const session = new Session({
    model: new MockLanguageModelV4({doStream: [textStep('Hi.')]}),
    contextWindow: 1_000_000,
    memory: {model: {model: observer}, observeAtShare: 0},
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'hello'});
  // As dropping signed thinking does: the same message, a new object.
  const history = session.history as ModelMessage[];
  history[history.length - 1] = {...history.at(-1)!};
  release();
  await session.settled();

  assert.equal(
    latestObservation(session.history)?.observation.covers,
    session.history.length,
  );
});

test('a full turn stops waiting for the Observer once it failed twice in a row, and says why it failed', async () => {
  const {sandbox} = tempSandbox();
  let observerCalls = 0;
  const observer = new MockLanguageModelV4({
    doGenerate: async () => {
      observerCalls++;
      throw new Error('overloaded');
    },
  });

  // Each call measures 46K tokens of a 50K window: past the 90% where the turn waits, short of over it.
  const fullStep = (id: string) => ({
    stream: simulateReadableStream({
      chunks: callChunks(['ping', {}, id]).map(c =>
        c.type === 'finish'
          ? {
              ...c,
              usage: {
                ...usage,
                inputTokens: {...usage.inputTokens, total: 46_000},
              },
            }
          : c,
      ),
    }),
  });

  const events: CoreEvent[] = [];
  const model = new MockLanguageModelV4({
    doStream: [
      fullStep('c1'),
      fullStep('c2'),
      fullStep('c3'),
      fullStep('c4'),
      textStep('Done.'),
    ],
  });

  const session = new Session({
    model,
    tools: longTurnTools(0),
    contextWindow: 50_000,
    memory: {model: {model: observer}, observeAtShare: 1},
    sandbox,
    onEvent: e => events.push(e),
  });

  const result = await session.run('do the big thing');
  await session.settled();
  session.dispose();

  assert.equal(result.status, 'completed', result.error);
  const forced = events.filter(
    e => e.type === 'memory.updated' && e.phase === 'observing' && e.forced,
  );

  assert.equal(forced.length, 2);
  assert.ok(observerCalls >= 2);
  const failed = events.find(
    e => e.type === 'memory.updated' && e.phase === 'failed',
  );

  assert.ok(failed?.type === 'memory.updated');
  assert.match(failed.error ?? '', /overloaded/);
  assert.equal(typeof failed.durationMs, 'number');
  assert.equal(failed.failures, 1);
});

test('a failed observation is tried again after a pause, between turns', async () => {
  const {sandbox} = tempSandbox();
  let calls = 0;
  const observer = new MockLanguageModelV4({
    doGenerate: async () => {
      if (++calls === 1) throw new Error('overloaded');

      return reply('<observations>\n* 🔴 User said hello\n</observations>');
    },
  });

  const session = new Session({
    model: new MockLanguageModelV4({doStream: [textStep('Hi.')]}),
    contextWindow: 1_000_000,
    memory: {model: {model: observer}, observeAtShare: 0, retryMs: 20},
    sandbox,
    onEvent: () => {},
  });

  await session.handle({type: 'session.message', text: 'hello'});
  await session.settled();
  assert.equal(latestObservation(session.history), undefined);

  await new Promise(r => setTimeout(r, 50));
  await session.settled();
  assert.equal(calls, 2);
  assert.match(
    latestObservation(session.history)?.observation.observations ?? '',
    /said hello/,
  );

  session.dispose();
});

test('memory.retry retries a failed observation on demand and clears retrying once automatic retries are exhausted', async () => {
  const {sandbox} = tempSandbox();
  let calls = 0;
  const observer = new MockLanguageModelV4({
    doGenerate: async () => {
      calls++;
      if (calls <= 4) throw new Error('overloaded');

      return reply('<observations>\n* 🔴 User said hello\n</observations>');
    },
  });

  const events: CoreEvent[] = [];
  const session = new Session({
    model: new MockLanguageModelV4({doStream: [textStep('Hi.')]}),
    contextWindow: 1_000_000,
    memory: {model: {model: observer}, observeAtShare: 0, retryMs: 5},
    sandbox,
    onEvent: e => events.push(e),
  });

  await session.handle({type: 'session.message', text: 'hello'});
  await session.settled();

  // Wait for the 3 automatic retries to fail as well (4 calls total).
  const deadline = Date.now() + 2_000;

  while (calls < 4 && Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 15));
    await session.settled();
  }

  assert.equal(calls, 4);
  const failures = events.filter(
    (e): e is Extract<CoreEvent, {type: 'memory.updated'}> =>
      e.type === 'memory.updated' && e.phase === 'failed',
  );

  assert.equal(failures.length, 4);
  assert.equal(failures[0]?.retrying, true);
  assert.equal(failures[3]?.retrying, undefined);
  assert.equal(latestObservation(session.history), undefined);

  await session.handle({type: 'memory.retry'});
  await session.settled();
  assert.equal(calls, 5);
  assert.match(
    latestObservation(session.history)?.observation.observations ?? '',
    /said hello/,
  );

  session.dispose();
});

test("a model resolved for one-shot requests isn't asked to cache them", () => {
  const harness = modelHarnessFor({
    adapter: 'anthropic',
    providerId: 'anthropic',
    modelId: 'claude-x',
  });

  const config = {reasoning: null, effort: null} as never;
  assert.deepEqual(harness.providerOptions(config).anthropic?.cacheControl, {
    type: 'ephemeral',
  });

  assert.equal(
    harness.providerOptions(config, {oneShot: true}).anthropic?.cacheControl,
    undefined,
  );
});
