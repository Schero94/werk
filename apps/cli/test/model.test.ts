import assert from 'node:assert/strict';
import {test} from 'node:test';

import {snapshotCatalog} from '@n8n-loop/core';

import {
  lookupModelConfig,
  parseModelSpec,
  resolveCliModel,
  resolveMemoryModel,
} from '../src/model.ts';

test('parseModelSpec normalizes vertex alias and validates format', () => {
  assert.deepEqual(parseModelSpec('vertex/claude-opus-5-5'), {
    providerId: 'google-vertex',
    modelId: 'claude-opus-5-5',
  });

  assert.deepEqual(parseModelSpec('anthropic/claude-sonnet-5-5'), {
    providerId: 'anthropic',
    modelId: 'claude-sonnet-5-5',
  });

  assert.throws(() => parseModelSpec('claude-opus-5-5'), /Invalid model spec/);
});

test("resolveCliModel resolves vertex/claude-opus-5-5 with the app's 200k default window and Anthropic harness", () => {
  const resolved = resolveCliModel({
    spec: 'vertex/claude-opus-5-5',
    effort: 'max',
    baseUrl: 'http://127.0.0.1:9999',
    env: {},
  });

  assert.equal(resolved.id, 'google-vertex/claude-opus-5-5');
  assert.equal(resolved.contextWindow, 200_000);
  assert.equal(resolved.maxOutput, 128_000);
  assert.deepEqual(resolved.providerOptions?.anthropic, {
    cacheControl: {type: 'ephemeral'},
    effort: 'max',
    thinking: {type: 'adaptive'},
  });
});

test('resolveCliModel resolves anthropic/claude-opus-5-5 via core resolveModel', () => {
  const resolved = resolveCliModel({
    spec: 'anthropic/claude-opus-5-5',
    effort: 'high',
    env: {ANTHROPIC_API_KEY: 'sk-ant-test'},
  });

  assert.equal(resolved.id, 'anthropic/claude-opus-5-5');
  assert.equal(resolved.contextWindow, 200_000);
  assert.equal(resolved.providerOptions?.anthropic?.effort, 'high');
});

test('resolves bifrost/* models with configFromBifrostModel', () => {
  const catalog = snapshotCatalog();
  const config = lookupModelConfig(
    catalog,
    'bifrost/vertex/gemini-4-neon',
    'medium',
  );

  assert.equal(config.providerId, 'bifrost');
  assert.equal(config.modelId, 'vertex/gemini-4-neon');
  assert.equal(config.adapter, 'google');
  assert.equal(config.effort, 'medium');
  assert.ok(config.contextWindow >= 200_000);

  const resolved = resolveCliModel({
    spec: 'bifrost/vertex/gemini-4-neon',
    effort: 'medium',
    baseUrl: 'https://bifrost.n8n.cloud',
    env: {BIFROST_API_KEY: 'test-vk'},
    catalog,
  });

  assert.equal(resolved.id, 'bifrost/vertex/gemini-4-neon');
  assert.equal(
    resolved.contextWindow,
    Math.min(config.contextWindow, config.contextLimit ?? Infinity),
  );
});

test("--context-limit lowers the window like a thread limit, and never raises it above the model's", () => {
  const opts = {
    spec: 'anthropic/claude-opus-5-5',
    env: {ANTHROPIC_API_KEY: 'k'},
  };

  assert.equal(
    resolveCliModel({...opts, contextLimit: 500_000}).contextWindow,
    500_000,
  );

  assert.equal(
    resolveCliModel({...opts, contextLimit: 5_000_000}).contextWindow,
    1_000_000,
  );
});

test("memory runs on the main provider's small model by default, as in the app", () => {
  const memory = resolveMemoryModel({
    mainSpec: 'anthropic/claude-opus-5-5',
    env: {ANTHROPIC_API_KEY: 'sk-ant-test'},
  });

  assert.equal(memory?.id, 'anthropic/claude-haiku-5-5');
  // Its own window (with the model's default cap), not --context-limit; one-shot, so nothing is cached.
  assert.equal(memory?.contextWindow, 200_000);
  assert.equal(memory?.providerOptions?.anthropic?.cacheControl, undefined);
});

test("--memory-model is used like the app's observer model setting, at its lowest effort", () => {
  const memory = resolveMemoryModel({
    mainSpec: 'vertex/claude-opus-5-5',
    memorySpec: 'vertex/claude-haiku-5-5',
    baseUrl: 'http://127.0.0.1:9999',
    env: {},
  });

  assert.equal(memory?.id, 'google-vertex/claude-haiku-5-5');
  assert.equal(memory?.providerOptions?.anthropic?.cacheControl, undefined);
  assert.equal(memory?.providerOptions?.anthropic?.effort, 'low');
});
