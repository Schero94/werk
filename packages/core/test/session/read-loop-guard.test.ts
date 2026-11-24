import assert from 'node:assert/strict';
import {mkdtempSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {test} from 'node:test';

import type {LanguageModelV4StreamPart} from '@ai-sdk/provider';
import type {CoreEvent} from '@n8n-loop/protocol';
import {LocalSandbox} from '@n8n-loop/sandbox';
import {type ModelMessage, simulateReadableStream} from 'ai';
import {MockLanguageModelV4} from 'ai/test';

import {ReadLoopGuard} from '../../src/control/loop/read-loop-guard.ts';
import {Session} from '../../src/index.ts';

const usage = {
  inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
  outputTokens: {total: 5, text: 5, reasoning: 0},
};

const stream = (chunks: LanguageModelV4StreamPart[]) => ({
  stream: simulateReadableStream({chunks}),
});

const toolCall = (
  id: string,
  toolName: string,
  input: Record<string, unknown>,
) =>
  stream([
    {type: 'tool-call', toolCallId: id, toolName, input: JSON.stringify(input)},
    {
      type: 'finish',
      usage,
      finishReason: {unified: 'tool-calls', raw: 'tool_use'},
    },
  ]);

const reply = (text: string) =>
  stream([
    {type: 'text-start', id: 't'},
    {type: 'text-delta', id: 't', delta: text},
    {type: 'text-end', id: 't'},
    {
      type: 'finish',
      usage,
      finishReason: {unified: 'stop', raw: 'end_turn'},
    },
  ]);

const toolResults = (history: readonly ModelMessage[]) =>
  history.flatMap(m =>
    m.role === 'tool'
      ? m.content.flatMap(p =>
          p.type === 'tool-result' && p.output.type === 'text'
            ? [p.output.value]
            : [],
        )
      : [],
  );

test('ReadLoopGuard warns once then stops after consecutive read-only steps', () => {
  const guard = new ReadLoopGuard({
    warnAfterSteps: 3,
    stopAfterSteps: 5,
    warnAfterFileRepeats: 10,
    stopAfterFileRepeats: 20,
  });

  assert.equal(guard.record([{tool: 'list_files', input: {}}]).kind, 'ok');
  assert.equal(
    guard.record([{tool: 'search', input: {pattern: 'a'}}]).kind,
    'ok',
  );

  const warn = guard.record([{tool: 'list_files', input: {}}]);
  assert.equal(warn.kind, 'warn');
  if (warn.kind === 'warn') assert.match(warn.message, /3 consecutive steps/);

  // Only warns once per streak.
  assert.equal(guard.record([{tool: 'list_files', input: {}}]).kind, 'ok');

  const stop = guard.record([{tool: 'list_files', input: {}}]);
  assert.equal(stop.kind, 'stop');
  if (stop.kind === 'stop')
    assert.match(stop.reason, /5 consecutive read-only steps/);
});

test('ReadLoopGuard warns and stops when the same file is read repeatedly', () => {
  const guard = new ReadLoopGuard({
    warnAfterSteps: 50,
    stopAfterSteps: 100,
    warnAfterFileRepeats: 2,
    stopAfterFileRepeats: 4,
  });

  assert.equal(
    guard.record([{tool: 'read_file', input: {path: 'a.ts', offset: 1}}]).kind,
    'ok',
  );

  const warn = guard.record([
    {tool: 'read_file', input: {path: 'a.ts', offset: 50}},
  ]);

  assert.equal(warn.kind, 'warn');
  if (warn.kind === 'warn') assert.match(warn.message, /`a\.ts` 2 times/);

  assert.equal(
    guard.record([{tool: 'read_file', input: {path: 'a.ts', offset: 100}}])
      .kind,
    'ok',
  );

  const stop = guard.record([
    {tool: 'read_file', input: {path: 'a.ts', offset: 1}},
  ]);

  assert.equal(stop.kind, 'stop');
  if (stop.kind === 'stop') assert.match(stop.reason, /read a\.ts 4 times/);
});

test('ReadLoopGuard resets its streak when any non-read tool runs', () => {
  const guard = new ReadLoopGuard({
    warnAfterSteps: 2,
    stopAfterSteps: 3,
    warnAfterFileRepeats: 2,
    stopAfterFileRepeats: 3,
  });

  assert.equal(
    guard.record([{tool: 'read_file', input: {path: 'a.ts'}}]).kind,
    'ok',
  );

  assert.equal(
    guard.record([{tool: 'read_file', input: {path: 'a.ts'}}]).kind,
    'warn',
  );

  // Any non-read tool resets both step count and per-file counts, and allows warning again later.
  assert.equal(
    guard.record([
      {tool: 'read_file', input: {path: 'a.ts'}},
      {tool: 'edit_file', input: {path: 'a.ts'}},
    ]).kind,
    'ok',
  );

  assert.equal(
    guard.record([{tool: 'read_file', input: {path: 'a.ts'}}]).kind,
    'ok',
  );

  assert.equal(
    guard.record([{tool: 'read_file', input: {path: 'a.ts'}}]).kind,
    'warn',
  );
});

test('Session injects a warning reminder and stops a read-only loop before maxSteps', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-read-loop-'));
  writeFileSync(path.join(dir, 'app.ts'), 'export const x = 1;\n');

  const events: CoreEvent[] = [];
  const model = new MockLanguageModelV4({
    doStream: [
      toolCall('c1', 'read_file', {path: 'app.ts'}),
      toolCall('c2', 'read_file', {path: 'app.ts'}),
      toolCall('c3', 'read_file', {path: 'app.ts'}),
      toolCall('c4', 'read_file', {path: 'app.ts'}),
      reply('should not be reached'),
    ],
  });

  const session = new Session({
    model,
    maxSteps: 50,
    readLoopGuard: {
      warnAfterSteps: 20,
      stopAfterSteps: 30,
      warnAfterFileRepeats: 2,
      stopAfterFileRepeats: 4,
    },
    sandbox: new LocalSandbox({root: dir, isolation: 'none'}),
    onEvent: e => events.push(e),
  });

  const result = await session.run('fix app.ts');

  assert.equal(result.status, 'step-limit');
  assert.match(result.error ?? '', /read app\.ts 4 times/);

  const finished = events.find(e => e.type === 'turn.finished');
  assert.equal(finished?.type, 'turn.finished');

  if (finished?.type === 'turn.finished') {
    assert.equal(finished.status, 'step-limit');
    assert.match(finished.error ?? '', /read app\.ts 4 times/);
  }

  const outputs = toolResults(session.history);
  assert.equal(outputs.length, 4);
  assert.doesNotMatch(outputs[0] ?? '', /Stop re-reading/);
  assert.match(outputs[1] ?? '', /<system_reminder>[\s\S]*Stop re-reading/);
  assert.doesNotMatch(outputs[2] ?? '', /Stop re-reading/);
});

test('Session resets the read-loop streak after an edit and completes normally', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-read-loop-'));
  writeFileSync(path.join(dir, 'app.ts'), 'export const x = 1;\n');

  const model = new MockLanguageModelV4({
    doStream: [
      toolCall('c1', 'read_file', {path: 'app.ts'}),
      toolCall('c2', 'read_file', {path: 'app.ts'}),
      toolCall('c3', 'edit_file', {
        path: 'app.ts',
        old_string: 'x = 1',
        new_string: 'x = 2',
      }),
      toolCall('c4', 'read_file', {path: 'app.ts'}),
      toolCall('c5', 'read_file', {path: 'app.ts'}),
      reply('Updated x to 2.'),
    ],
  });

  const session = new Session({
    model,
    policy: 'yolo',
    maxSteps: 50,
    readLoopGuard: {
      warnAfterSteps: 2,
      stopAfterSteps: 3,
      warnAfterFileRepeats: 2,
      stopAfterFileRepeats: 3,
    },
    sandbox: new LocalSandbox({root: dir, isolation: 'none'}),
    onEvent: () => {},
  });

  const result = await session.run('update x');

  assert.equal(result.status, 'completed');
  assert.equal(result.text, 'Updated x to 2.');
});
