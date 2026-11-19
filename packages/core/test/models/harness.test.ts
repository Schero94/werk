import assert from 'node:assert/strict';
import {test} from 'node:test';

import type {ToolSet} from 'ai';

import {modelHarnessFor} from '../../src/index.ts';
import {
  composeModelHarness,
  type ModelHarnessLayer,
} from '../../src/intelligence/models/harness/harness.ts';

const call = {sessionId: 's', cacheKey: 'k', step: 0};

test('modelHarnessFor picks the layers that match, broadest first', () => {
  assert.deepEqual(
    modelHarnessFor({
      adapter: 'anthropic',
      providerId: 'anthropic',
      modelId: 'claude-x',
    }).layers,
    ['base', 'anthropic'],
  );

  assert.deepEqual(
    modelHarnessFor({adapter: 'openai', providerId: 'openai', modelId: 'gpt'})
      .layers,
    ['base', 'openai'],
  );
});

test('the base layer adds the cache key without overriding one already set', () => {
  const p = modelHarnessFor({
    adapter: 'openai',
    providerId: 'openai',
    modelId: 'gpt',
  });

  assert.deepEqual(p.request({}, call), {openai: {promptCacheKey: 'k'}});
  assert.deepEqual(
    p.request({openai: {promptCacheKey: 'x', reasoningEffort: 'low'}}, call),
    {
      openai: {promptCacheKey: 'x', reasoningEffort: 'low'},
    },
  );
});

test('the memory policy runs through the layers', () => {
  const policy = {
    observeNewShare: 0.1,
    observeMidTurnAtShare: 0.6,
    waitAtShare: 0.9,
    observeAtShare: 0.2,
    reflectAtShare: 0.15,
    reflectToShare: 0.09,
    workingSetShare: 0.01,
    cacheTtlMs: 300_000,
    retryMs: 30_000,
  };

  const p = modelHarnessFor({
    adapter: 'openai',
    providerId: 'openai',
    modelId: 'gpt',
  });

  assert.deepEqual(p.memory(policy, {contextWindow: 200_000}), policy);
  const longCache: ModelHarnessLayer = {
    name: 'long',
    match: {},
    memory: m => ({...m, cacheTtlMs: 3_600_000}),
  };

  const composed = composeModelHarness([
    longCache,
    {
      name: 'half',
      match: {},
      memory: m => ({...m, cacheTtlMs: m.cacheTtlMs / 2}),
    },
  ]);

  assert.equal(composed.memory(policy, {}).cacheTtlMs, 1_800_000);
});

test('layers run in order and can rename tools', () => {
  const rename: ModelHarnessLayer = {
    name: 'rename',
    match: {model: /^glm-/},
    tools: ({tools, names}) => {
      const {read_file, ...rest} = tools;

      return {
        tools: {...rest, ...(read_file ? {Read: read_file} : {})},
        names: {...names, Read: 'read_file'},
      };
    },
    system: s => `${s}!`,
  };

  const shout: ModelHarnessLayer = {
    name: 'shout',
    match: {},
    system: s => s.toUpperCase(),
  };

  const p = composeModelHarness([shout, rename]);
  assert.equal(p.system('hi', call), 'HI!');
  const out = p.tools({read_file: {}, search: {}} as unknown as ToolSet, call);
  assert.deepEqual(Object.keys(out.tools).sort(), ['Read', 'search']);
  assert.deepEqual(out.names, {Read: 'read_file'});
  assert.equal(
    modelHarnessFor({adapter: 'openai', providerId: 'x', modelId: 'glm-5'}, [
      rename,
    ]).layers[0],
    'rename',
  );
});
