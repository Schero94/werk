import assert from 'node:assert/strict';
import {test} from 'node:test';

import {snapshotCatalog} from '@n8n-loop/core';

import {
  defaultMemoryModelSpec,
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

test('resolveCliModel resolves vertex/claude-opus-5-5 with full catalog contextWindow and Anthropic harness', () => {
  const resolved = resolveCliModel({
    spec: 'vertex/claude-opus-5-5',
    effort: 'max',
    baseUrl: 'http://127.0.0.1:9999',
    env: {},
  });

  assert.equal(resolved.id, 'google-vertex/claude-opus-5-5');
  assert.equal(resolved.contextWindow, 1_000_000);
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
  assert.equal(resolved.contextWindow, 1_000_000);
  assert.equal(resolved.providerOptions?.anthropic?.effort, 'high');
});

test('resolves bifrost/* models with configFromBifrostModel and uncapped contextWindow', () => {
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
  assert.equal(config.contextLimit, undefined);
  assert.ok(config.contextWindow >= 200_000);

  const resolved = resolveCliModel({
    spec: 'bifrost/vertex/gemini-4-neon',
    effort: 'medium',
    baseUrl: 'https://bifrost.n8n.cloud',
    env: {BIFROST_API_KEY: 'test-vk'},
    catalog,
  });

  assert.equal(resolved.id, 'bifrost/vertex/gemini-4-neon');
  assert.equal(resolved.contextWindow, config.contextWindow);
});

test('defaultMemoryModelSpec prefers Sonnet 5.5 for Opus main models', () => {
  assert.equal(
    defaultMemoryModelSpec('vertex/claude-opus-5-5'),
    'vertex/claude-sonnet-5-5',
  );

  assert.equal(
    defaultMemoryModelSpec('anthropic/claude-opus-5-5'),
    'anthropic/claude-sonnet-5-5',
  );

  assert.equal(
    defaultMemoryModelSpec('anthropic/claude-haiku-5-5'),
    'anthropic/claude-haiku-5-5',
  );
});

test('resolveMemoryModel configures one-shot observer without cacheControl', () => {
  const memory = resolveMemoryModel({
    mainSpec: 'vertex/claude-opus-5-5',
    baseUrl: 'http://127.0.0.1:9999',
    env: {},
  });

  assert.equal(memory.id, 'google-vertex/claude-sonnet-5-5');
  assert.equal(memory.contextWindow, 1_000_000);
  assert.equal(memory.providerOptions?.anthropic?.cacheControl, undefined);
  assert.equal(memory.providerOptions?.anthropic?.effort, 'low');
});
