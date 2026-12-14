import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test} from 'node:test';

import {
  latestObservation,
  type MemoryModel,
  modelHarnessFor,
  snapshotCatalog,
} from '@n8n-loop/core';
import type {CoreEvent} from '@n8n-loop/protocol';
import {simulateReadableStream} from 'ai';
import {MockLanguageModelV4} from 'ai/test';

import {parseCliArgs} from '../src/args.ts';
import {lookupModelConfig, type ResolvedCliModel} from '../src/model.ts';
import {runCli} from '../src/run.ts';
import {loadSession} from '../src/sessions.ts';

function usage(input = 100, output = 20) {
  return {
    inputTokens: {total: input, noCache: input, cacheRead: 0, cacheWrite: 0},
    outputTokens: {total: output, text: output, reasoning: 0},
  };
}

function textStream(text: string) {
  return {
    stream: simulateReadableStream({
      chunks: [
        {type: 'text-start' as const, id: 't1'},
        {type: 'text-delta' as const, id: 't1', delta: text},
        {type: 'text-end' as const, id: 't1'},
        {
          type: 'finish' as const,
          usage: usage(),
          finishReason: {unified: 'stop' as const, raw: 'end_turn'},
        },
      ],
    }),
  };
}

function toolCallStream(id: string, toolName: string, input: object) {
  return {
    stream: simulateReadableStream({
      chunks: [
        {
          type: 'tool-call' as const,
          toolCallId: id,
          toolName,
          input: JSON.stringify(input),
        },
        {
          type: 'finish' as const,
          usage: usage(),
          finishReason: {unified: 'tool-calls' as const, raw: 'tool_use'},
        },
      ],
    }),
  };
}

function makeMainModel(
  model: MockLanguageModelV4,
  contextWindow = 1_000_000,
): ResolvedCliModel {
  const config = lookupModelConfig(
    snapshotCatalog(),
    'anthropic/claude-opus-5-5',
  );

  return {
    id: config.id,
    label: 'Anthropic: Claude Opus 5.5',
    model,
    contextWindow,
    maxOutput: config.maxOutput,
    modelHarness: modelHarnessFor({
      adapter: 'anthropic',
      providerId: 'anthropic',
      modelId: 'claude-opus-5-5',
    }),
    inputs: {image: true, pdf: true},
    config,
  };
}

test('end-to-end: LocalSandbox + run_script + JSONL save and resume', async t => {
  const workDir = mkdtempSync(join(tmpdir(), 'loop-cli-work-'));
  const sessionDir = mkdtempSync(join(tmpdir(), 'loop-cli-sess-'));
  t.after(() => {
    rmSync(workDir, {recursive: true, force: true});
    rmSync(sessionDir, {recursive: true, force: true});
  });

  writeFileSync(join(workDir, 'seed.txt'), 'hello from seed\n');

  const mainMock = new MockLanguageModelV4({
    doStream: [
      toolCallStream('call-1', 'run_script', {
        title: 'Read seed and write output',
        code: [
          'const seed = await fs.read("seed.txt");',
          'await fs.write("out.txt", seed.trim() + " + script");',
          'const check = await sh("cat out.txt");',
          'return {out: check.output.trim()};',
        ].join('\n'),
      }),
      textStream('Wrote out.txt successfully.'),
    ],
  });

  let stdout = '';
  const opts = parseCliArgs(
    [
      '-p',
      'Process seed.txt',
      '--cwd',
      workDir,
      '--no-memory',
      '--output',
      'stream-json',
      '--session-dir',
      sessionDir,
    ],
    {},
    workDir,
  );

  const result = await runCli(opts, 'Process seed.txt', {
    mainModel: makeMainModel(mainMock),
    writeStdout: chunk => {
      stdout += chunk;
    },
  });

  assert.equal(result.status, 'completed');

  const firstCall = mainMock.doStreamCalls[0];
  assert.ok(firstCall);
  const system = firstCall.prompt
    .filter(m => m.role === 'system')
    .map(m => m.content)
    .join('\n');

  assert.match(system, /# Working unattended/);
  assert.match(system, /no user to ask/);
  assert.match(system, /Listing it as a caveat/);
  assert.equal(result.text, 'Wrote out.txt successfully.');
  assert.equal(
    readFileSync(join(workDir, 'out.txt'), 'utf8'),
    'hello from seed + script',
  );

  const lines = stdout
    .trim()
    .split('\n')
    .map(l => JSON.parse(l) as {type: string});

  assert.ok(lines.some(l => l.type === 'tool.finished'));
  assert.equal(lines.at(-1)?.type, 'cli.result');

  // Verify JSONL session was saved and can be resumed.
  const loaded = loadSession(result.sessionId, sessionDir);
  assert.ok(loaded.messages.length >= 3);

  const resumeMock = new MockLanguageModelV4({
    doStream: [textStream('Resumed cleanly.')],
  });

  const resumeOpts = parseCliArgs(
    [
      '-p',
      'Continue',
      '--cwd',
      workDir,
      '--no-memory',
      '--resume',
      result.sessionId,
      '--session-dir',
      sessionDir,
    ],
    {},
    workDir,
  );

  const resumed = await runCli(resumeOpts, 'Continue', {
    mainModel: makeMainModel(resumeMock),
    writeStdout: () => {},
  });

  assert.equal(resumed.status, 'completed');
  assert.equal(resumed.sessionId, result.sessionId);
  const firstPrompt = resumeMock.doStreamCalls[0]?.prompt ?? [];
  assert.ok(
    firstPrompt.length > 3,
    'Resumed call should include prior turn history',
  );
});

test('end-to-end: spawn_agent runs subagent with run_script in LocalSandbox', async t => {
  const workDir = mkdtempSync(join(tmpdir(), 'loop-cli-subagent-'));
  t.after(() => rmSync(workDir, {recursive: true, force: true}));

  writeFileSync(join(workDir, 'secret.txt'), '42\n');

  let calls = 0;
  const mock = new MockLanguageModelV4({
    doStream: async () => {
      calls++;

      if (calls === 1) {
        return toolCallStream('parent-call-1', 'spawn_agent', {
          description: 'Read secret.txt',
          task: 'Read secret.txt and report the number.',
        });
      }

      if (calls === 2) {
        return toolCallStream('child-call-1', 'run_script', {
          title: 'Read secret.txt',
          code: 'return (await fs.read("secret.txt")).trim();',
        });
      }

      if (calls === 3) {
        return textStream('The secret number is 42.');
      }

      return textStream('Subagent reported 42.');
    },
  });

  const events: CoreEvent[] = [];
  const opts = parseCliArgs(
    [
      '-p',
      'Use a subagent to read secret.txt',
      '--cwd',
      workDir,
      '--no-memory',
      '--no-session-persistence',
    ],
    {},
    workDir,
  );

  const result = await runCli(opts, 'Use a subagent to read secret.txt', {
    mainModel: makeMainModel(mock),
    writeStdout: () => {},
    onEvent: e => events.push(e),
  });

  assert.equal(result.status, 'completed');
  assert.equal(result.text, 'Subagent reported 42.');
  assert.ok(events.some(e => e.type === 'agent.started'));
  assert.ok(events.some(e => e.type === 'agent.finished'));
});

test('end-to-end: observational memory observes turn and persists marks to JSONL', async t => {
  const workDir = mkdtempSync(join(tmpdir(), 'loop-cli-mem-'));
  const sessionDir = mkdtempSync(join(tmpdir(), 'loop-cli-mem-sess-'));
  t.after(() => {
    rmSync(workDir, {recursive: true, force: true});
    rmSync(sessionDir, {recursive: true, force: true});
  });

  // Enough text to cross observeAtShare (0.2) of a 12_000-token test window while fitting system+tools.
  const longReply = 'Observed detail line. '.repeat(600);
  const mainMock = new MockLanguageModelV4({
    doStream: [textStream(longReply)],
  });

  const observerMock = new MockLanguageModelV4({
    doStream: [
      textStream(
        '<observations>\n- User asked for a summary; agent wrote detailed notes.\n</observations>\n<current-task>Done</current-task>\n<working-set>- none</working-set>',
      ),
    ],
  });

  const memoryModel: MemoryModel = {
    id: 'anthropic/claude-sonnet-5-5',
    model: observerMock,
    contextWindow: 1_000_000,
    maxOutput: 128_000,
  };

  const events: CoreEvent[] = [];
  const opts = parseCliArgs(
    [
      '-p',
      'Write detailed notes.',
      '--cwd',
      workDir,
      '--session-dir',
      sessionDir,
    ],
    {},
    workDir,
  );

  const result = await runCli(opts, 'Write detailed notes.', {
    mainModel: makeMainModel(mainMock, 12_000),
    memoryModel,
    writeStdout: () => {},
    onEvent: e => events.push(e),
  });

  assert.equal(result.status, 'completed');
  assert.ok(
    observerMock.doStreamCalls.length >= 1,
    'Observer model should have been called',
  );

  assert.ok(
    events.some(e => e.type === 'memory.updated' && e.phase === 'observed'),
    'Should emit memory.updated observed event',
  );

  const loaded = loadSession(result.sessionId, sessionDir);
  const obs = latestObservation(loaded.messages);
  assert.ok(obs, 'Saved JSONL history should contain the observation mark');
  assert.match(obs.observation.observations, /detailed notes/i);
});
