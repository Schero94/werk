import assert from 'node:assert/strict';
import {describe, it} from 'node:test';

import {
  CompositeTelemetryAdapter,
  createScopedTelemetryClient,
  createTelemetryClient,
  DEFAULT_AI_OBSERVABILITY_ENABLED,
  resolveBrowserTelemetryConfig,
  resolveNodeTelemetryConfig,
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

  it('can disable AI observability independently from product analytics and error tracking', () => {
    const adapter = makeMemoryAdapter();
    let tracked = 0;
    let errors = 0;

    adapter.capture = () => {
      tracked += 1;
    };

    adapter.captureException = () => {
      errors += 1;
    };

    const client = createTelemetryClient({
      adapter,
      enabled: true,
      aiObservabilityEnabled: false,
    });

    assert.equal(client.isEnabled(), true);
    assert.equal(client.isAiObservabilityEnabled(), false);

    client.track('app_opened', {
      is_signed_in: false,
      host_mode: 'local-server',
    });

    client.captureError(new Error('boom'), {
      error_source: 'startup',
      handled: true,
    });

    client.captureAiGeneration({
      traceId: 't-off',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
    });

    client.captureAiTrace({traceId: 't-off'});
    client.captureAiSpan({traceId: 't-off', spanName: 'tool'});
    client.captureAiEmbedding({
      traceId: 't-off',
      provider: 'openai',
      model: 'text-embedding-3-small',
    });

    assert.equal(tracked, 1);
    assert.equal(errors, 1);
    assert.equal(adapter.aiEvents.length, 0);

    client.setAiObservabilityEnabled(true);
    assert.equal(client.isAiObservabilityEnabled(), true);

    const scoped = createScopedTelemetryClient(client, {
      distinctId: 'acct-1',
      aiObservabilityEnabled: false,
    });

    assert.equal(scoped.isAiObservabilityEnabled(), false);
    scoped.captureAiGeneration({
      traceId: 't-scoped-off',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
    });

    assert.equal(adapter.aiEvents.length, 0);

    scoped.setAiObservabilityEnabled(true);
    scoped.captureAiGeneration({
      traceId: 't-scoped-on',
      provider: 'anthropic',
      model: 'claude-sonnet-4-5',
    });

    assert.equal(adapter.aiEvents.length, 1);
  });

  it('resolves AI observability flag from default and env overrides', () => {
    assert.equal(
      resolveNodeTelemetryConfig({isProduction: true, env: {}})
        .aiObservabilityEnabled,
      DEFAULT_AI_OBSERVABILITY_ENABLED,
    );

    assert.equal(
      resolveNodeTelemetryConfig({
        isProduction: true,
        env: {AI_OBSERVABILITY_ENABLED: 'true'},
      }).aiObservabilityEnabled,
      true,
    );

    assert.equal(
      resolveNodeTelemetryConfig({
        isProduction: true,
        env: {AI_OBSERVABILITY_ENABLED: 'false'},
      }).aiObservabilityEnabled,
      false,
    );

    assert.equal(
      resolveNodeTelemetryConfig({
        isProduction: true,
        env: {AI_OBSERVABILITY_DISABLED: '1'},
      }).aiObservabilityEnabled,
      false,
    );

    assert.equal(
      resolveBrowserTelemetryConfig({
        isProduction: true,
        env: {VITE_AI_OBSERVABILITY_ENABLED: '0'},
      }).aiObservabilityEnabled,
      false,
    );
  });
});
