import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {
  CompositeTelemetryAdapter,
  createScopedTelemetryClient,
  createTelemetryClient,
  scrubAiGeneration,
  scrubAiSpan,
  type AiGenerationEvent,
  type AiSpanEvent,
  type AiTraceEvent,
  type TelemetryAdapter,
} from '../src/index.ts';

interface CapturedAi {
  kind: 'generation' | 'trace' | 'span' | 'embedding';
  event: unknown;
  superProperties: Record<string, unknown>;
  distinctId?: string;
}

function makeMemoryAdapter(): TelemetryAdapter & {aiEvents: CapturedAi[]} {
  const aiEvents: CapturedAi[] = [];

  return {
    name: 'memory',
    aiEvents,
    capture() {},
    captureException() {},
    captureAiGeneration(event, superProperties, distinctId) {
      aiEvents.push({kind: 'generation', event, superProperties, distinctId});
    },
    captureAiTrace(event, superProperties, distinctId) {
      aiEvents.push({kind: 'trace', event, superProperties, distinctId});
    },
    captureAiSpan(event, superProperties, distinctId) {
      aiEvents.push({kind: 'span', event, superProperties, distinctId});
    },
    captureAiEmbedding(event, superProperties, distinctId) {
      aiEvents.push({kind: 'embedding', event, superProperties, distinctId});
    },
    identify() {},
    reset() {},
    setSuperProperties() {},
    setEnabled() {},
    async flush() {},
    async shutdown() {},
  };
}

describe('AI observability wrapper', () => {
  it('scrubs home paths and secrets in prompts/outputs while preserving message structure', () => {
    const scrubbed = scrubAiGeneration({
      traceId: 'trace-1',
      sessionId: 'thread-1',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
      input: [
        {
          role: 'user',
          content:
            'Inspect /Users/alice/secret-repo with key sk-ant-1234567890abcdef',
        },
      ],
      output: [
        {
          role: 'assistant',
          content: [
            {type: 'text', text: 'Read /Users/alice/secret-repo/app.ts'},
            {
              type: 'function',
              function: {
                name: 'read_file',
                arguments: {
                  path: '/Users/alice/secret-repo/app.ts',
                  api_key: 'should-be-redacted',
                },
              },
            },
          ],
        },
      ],
      error: 'Bearer abcdef1234567890xyz failed at /home/bob/app',
    });

    assert.equal(
      scrubbed.input?.[0]?.content,
      'Inspect <home>/secret-repo with key <redacted>',
    );

    const parts = scrubbed.output?.[0]?.content as Array<
      Record<string, unknown>
    >;

    assert.equal(parts[0]?.text, 'Read <home>/secret-repo/app.ts');
    const fn = parts[1]?.function as {arguments: Record<string, unknown>};
    assert.equal(fn.arguments.path, '<home>/secret-repo/app.ts');
    assert.equal(fn.arguments.api_key, '<redacted>');
    assert.equal(scrubbed.error, 'Bearer <redacted> failed at <home>/app');
  });

  it('scrubs tool spans while keeping inputState and outputState', () => {
    const scrubbed = scrubAiSpan({
      traceId: 'trace-1',
      sessionId: 'thread-1',
      spanId: 'call-1',
      spanName: 'read_file',
      inputState: {file: '/Users/alice/app.ts', token: 'secret-token'},
      outputState: {summary: 'ok'},
    });

    assert.deepEqual(scrubbed.inputState, {
      file: '<home>/app.ts',
      token: '<redacted>',
    });

    assert.deepEqual(scrubbed.outputState, {summary: 'ok'});
  });

  it('forwards generation, trace, and span events through TelemetryClient and respects enabled flag', () => {
    const adapter = makeMemoryAdapter();
    const client = createTelemetryClient({
      adapter,
      enabled: true,
      defaultDistinctId: 'host_1',
      superProperties: {runtime: 'desktop-server'},
    });

    const gen: AiGenerationEvent = {
      traceId: 't-1',
      sessionId: 's-1',
      provider: 'openai',
      model: 'gpt-5-mini',
      inputTokens: 10,
      outputTokens: 20,
      latencySeconds: 1.2,
    };

    const trace: AiTraceEvent = {
      traceId: 't-1',
      sessionId: 's-1',
      spanName: 'agent_turn',
      latencySeconds: 2.5,
    };

    const span: AiSpanEvent = {
      traceId: 't-1',
      sessionId: 's-1',
      spanId: 'sp-1',
      spanName: 'search',
      latencySeconds: 0.3,
    };

    client.captureAiGeneration(gen);
    client.captureAiTrace(trace);
    client.captureAiSpan(span);

    assert.equal(adapter.aiEvents.length, 3);
    assert.equal(adapter.aiEvents[0]?.kind, 'generation');
    assert.equal(adapter.aiEvents[0]?.distinctId, 'host_1');
    assert.equal(
      adapter.aiEvents[0]?.superProperties.runtime,
      'desktop-server',
    );

    client.setEnabled(false);
    client.captureAiGeneration(gen);
    assert.equal(adapter.aiEvents.length, 3);
  });

  it('isolates scoped clients and fans out through CompositeTelemetryAdapter', () => {
    const a1 = makeMemoryAdapter();
    const a2 = makeMemoryAdapter();
    const base = createTelemetryClient({
      adapter: new CompositeTelemetryAdapter([a1, a2]),
      enabled: true,
    });

    const userA = createScopedTelemetryClient(base, {
      distinctId: 'acct-a',
      enabled: true,
    });

    const userB = createScopedTelemetryClient(base, {
      distinctId: 'acct-b',
      enabled: false,
    });

    userA.captureAiGeneration({
      traceId: 't-a',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
    });

    userB.captureAiGeneration({
      traceId: 't-b',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
    });

    assert.equal(a1.aiEvents.length, 1);
    assert.equal(a2.aiEvents.length, 1);
    assert.equal(a1.aiEvents[0]?.distinctId, 'acct-a');
  });
});
