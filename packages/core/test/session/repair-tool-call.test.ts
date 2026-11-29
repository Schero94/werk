import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import test from 'node:test';

import type {LanguageModelV4StreamPart} from '@ai-sdk/provider';
import type {CoreEvent} from '@n8n-loop/protocol';
import {LocalSandbox} from '@n8n-loop/sandbox';
import {
  InvalidToolInputError,
  NoSuchToolError,
  simulateReadableStream,
  tool,
  type ToolSet,
} from 'ai';
import {MockLanguageModelV4} from 'ai/test';
import {z} from 'zod';

import {
  repairJsonInput,
  repairToolCall,
} from '../../src/control/loop/repair-tool-call.ts';
import {Session} from '../../src/control/loop/session.ts';
import {baseModelHarness} from '../../src/intelligence/models/harness/registry.ts';

const USAGE = {
  inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
  outputTokens: {total: 5, text: 5, reasoning: 0},
};

const finishChunk = (unified: 'stop' | 'tool-calls' = 'stop') =>
  ({
    type: 'finish',
    usage: USAGE,
    finishReason: {unified, raw: unified},
  }) as const;

const textStream = (text: string) => ({
  stream: simulateReadableStream<LanguageModelV4StreamPart>({
    chunks: [
      {type: 'text-start', id: 't1'},
      {type: 'text-delta', id: 't1', delta: text},
      {type: 'text-end', id: 't1'},
      finishChunk('stop'),
    ],
  }),
});

const toolCallStream = (
  toolCallId: string,
  toolName: string,
  input: string,
  opts: {withInputStart?: boolean} = {},
) => ({
  stream: simulateReadableStream<LanguageModelV4StreamPart>({
    chunks: [
      ...(opts.withInputStart
        ? [{type: 'tool-input-start' as const, id: toolCallId, toolName}]
        : []),
      {type: 'tool-call', toolCallId, toolName, input},
      finishChunk('tool-calls'),
    ],
  }),
});

const dummyTools: ToolSet = {
  read_file: tool({
    description: 'Read a file',
    inputSchema: z.object({path: z.string()}),
  }),
  renamed_read: tool({
    description: 'Harness-renamed read_file',
    inputSchema: z.object({path: z.string()}),
  }),
};

const repairArgs = (
  toolName: string,
  input: string,
  error: NoSuchToolError | InvalidToolInputError,
) =>
  repairToolCall({
    instructions: undefined,
    system: undefined,
    messages: [],
    toolCall: {type: 'tool-call', toolCallId: 'c1', toolName, input},
    tools: dummyTools,
    inputSchema: async () => ({type: 'object'}),
    error,
  });

test('repairJsonInput repairs trailing commas, double-encoded JSON, unescaped quotes, control chars and fences', () => {
  // Trailing commas in objects and arrays
  assert.deepEqual(
    JSON.parse(repairJsonInput('{"path": "a.ts", "items": [1, 2,],}')!),
    {path: 'a.ts', items: [1, 2]},
  );

  // Double-encoded JSON string payload
  const doubleEncoded = JSON.stringify(JSON.stringify({path: 'b.ts'}));
  assert.deepEqual(JSON.parse(repairJsonInput(doubleEncoded)!), {path: 'b.ts'});

  // Unescaped interior double quotes in string value
  assert.deepEqual(
    JSON.parse(repairJsonInput('{"command": "echo "hello" world"}')!),
    {command: 'echo "hello" world'},
  );

  // Raw newlines and tabs inside string values + invalid escape sequences
  assert.deepEqual(
    JSON.parse(repairJsonInput('{"text": "line1\nline2\t\\s", "ok": true,}')!),
    {text: 'line1\nline2\t\\s', ok: true},
  );

  // Markdown code-fenced JSON
  assert.deepEqual(
    JSON.parse(repairJsonInput('```json\n{"path": "c.ts",}\n```')!),
    {path: 'c.ts'},
  );

  // Unrepairable input returns undefined
  assert.equal(repairJsonInput('not json at all'), undefined);
  assert.equal(repairJsonInput(''), undefined);
});

test('repairToolCall preserves model-facing (harness-renamed) tool names and fixes case mismatches', async () => {
  const repaired = await repairArgs(
    'renamed_read',
    '{"path": "hello.txt",}',
    new InvalidToolInputError({
      toolName: 'renamed_read',
      toolInput: '{"path": "hello.txt",}',
      cause: new Error('Unexpected token'),
    }),
  );

  assert.equal(repaired?.toolName, 'renamed_read');
  assert.deepEqual(JSON.parse(repaired!.input), {path: 'hello.txt'});

  const caseFixed = await repairArgs(
    'RENAMED_READ',
    '{"path": "hello.txt",}',
    new NoSuchToolError({
      toolName: 'RENAMED_READ',
      availableTools: Object.keys(dummyTools),
    }),
  );

  assert.equal(caseFixed?.toolName, 'renamed_read');
  assert.deepEqual(JSON.parse(caseFixed!.input), {path: 'hello.txt'});

  const unrepairable = await repairArgs(
    'renamed_read',
    '{totally broken',
    new InvalidToolInputError({
      toolName: 'renamed_read',
      toolInput: '{totally broken',
      cause: new Error('Unexpected token'),
    }),
  );

  assert.equal(unrepairable, null);
});

test('Session repairs malformed JSON tool calls deterministically, including harness-renamed tools', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-repair-'));
  writeFileSync(path.join(dir, 'hello.txt'), 'hello from disk\n');

  const events: CoreEvent[] = [];
  const harness = {
    ...baseModelHarness,
    tools(tools: ToolSet) {
      const renamed: ToolSet = {};
      const names: Record<string, string> = {};

      for (const [k, v] of Object.entries(tools)) {
        const alias = k === 'read_file' ? 'read_file_v2' : k;
        renamed[alias] = v;
        names[alias] = k;
      }

      return {tools: renamed, names};
    },
  };

  const session = new Session({
    model: new MockLanguageModelV4({
      doStream: [
        // Trailing comma + harness-renamed tool name
        toolCallStream('c1', 'read_file_v2', '{"path": "hello.txt",}', {
          withInputStart: true,
        }),
        textStream('Read it.'),
      ],
    }),
    modelHarness: harness,
    sandbox: new LocalSandbox({root: dir, isolation: 'none'}),
    onEvent: e => events.push(e),
  });

  await session.handle({type: 'session.message', text: 'read it'});
  const turn = events.findLast(e => e.type === 'turn.finished');
  assert.equal(turn?.status, 'completed');

  const finished = events.filter(e => e.type === 'tool.finished');
  assert.equal(finished.length, 1);
  assert.equal(finished[0]!.ok, true);
  assert.match(finished[0]!.output ?? '', /hello from disk/);
});

test('Session bounds consecutive SDK-rejected invalid steps and emits balanced tool.finished events', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-invalid-'));
  const events: CoreEvent[] = [];
  let modelCalls = 0;

  const session = new Session({
    model: new MockLanguageModelV4({
      doStream: async () => {
        modelCalls++;

        return toolCallStream(
          `bad-${modelCalls}`,
          'read_file',
          '{unrepairable:::json',
          {withInputStart: true},
        );
      },
    }),
    sandbox: new LocalSandbox({root: dir, isolation: 'none'}),
    maxSteps: 50,
    onEvent: e => events.push(e),
  });

  await session.handle({type: 'session.message', text: 'go'});
  const turn = events.findLast(e => e.type === 'turn.finished');
  assert.equal(turn?.status, 'failed');
  assert.match(turn?.error ?? '', /consecutive invalid tool calls/);
  // Bounded well below maxSteps (4 consecutive invalid steps)
  assert.equal(modelCalls, 4);

  // Every `tool.started` has a matching `tool.finished` (no dangling started events)
  const startedIds = new Set(
    events.filter(e => e.type === 'tool.started').map(e => e.callId),
  );

  const finishedIds = new Set(
    events.filter(e => e.type === 'tool.finished').map(e => e.callId),
  );

  assert.equal(startedIds.size, 4);
  assert.deepEqual(finishedIds, startedIds);
});

test('Session drains user steers on invalid-step recovery and resets the invalid-step streak', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-invalid-steer-'));
  const events: CoreEvent[] = [];
  let modelCalls = 0;

  const session: Session = new Session({
    model: new MockLanguageModelV4({
      doStream: async () => {
        modelCalls++;

        // Steer arrives during the 3rd invalid step — should drain and reset the counter.
        if (modelCalls === 3) {
          session.steer('Stop calling tools and just reply');
        }

        if (modelCalls <= 5) {
          return toolCallStream(
            `bad-${modelCalls}`,
            'read_file',
            '{unrepairable:::json',
            {withInputStart: true},
          );
        }

        return textStream('Recovered after steer.');
      },
    }),
    sandbox: new LocalSandbox({root: dir, isolation: 'none'}),
    maxSteps: 20,
    onEvent: e => events.push(e),
  });

  await session.handle({type: 'session.message', text: 'go'});
  const turn = events.findLast(e => e.type === 'turn.finished');
  assert.equal(turn?.status, 'completed');
  // Without resetting on steer, 5 invalid steps would have failed at step 4.
  assert.equal(modelCalls, 6);
  assert.ok(events.some(e => e.type === 'turn.steered'));
});
