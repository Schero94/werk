import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';

import type {LanguageModelV4StreamPart} from '@ai-sdk/provider';
import {LocalSandbox} from '@n8n-loop/sandbox';
import {simulateReadableStream} from 'ai';

export const usage = {
  inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
  outputTokens: {total: 5, text: 5, reasoning: 0},
};

/** A model reply that calls the given tools, each `[toolName, input, id]`. */
export function callsStep(...calls: [string, object, string][]) {
  const chunks: LanguageModelV4StreamPart[] = [
    ...calls.map(([toolName, input, id]): LanguageModelV4StreamPart => ({
      type: 'tool-call',
      toolCallId: id,
      toolName,
      input: JSON.stringify(input),
    })),
    {
      type: 'finish',
      usage,
      finishReason: {unified: 'tool-calls', raw: 'tool_use'},
    },
  ];

  return {stream: simulateReadableStream({chunks})};
}

export function textStep(text: string) {
  const chunks: LanguageModelV4StreamPart[] = [
    {type: 'text-start', id: 't'},
    {type: 'text-delta', id: 't', delta: text},
    {type: 'text-end', id: 't'},
    {type: 'finish', usage, finishReason: {unified: 'stop', raw: 'end_turn'}},
  ];

  return {stream: simulateReadableStream({chunks})};
}

export function tempSandbox() {
  const dir = mkdtempSync(path.join(tmpdir(), 'rokura-test-'));

  return {dir, sandbox: new LocalSandbox({root: dir, isolation: 'none'})};
}
