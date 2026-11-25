import assert from 'node:assert/strict';
import {test} from 'node:test';

import {MockLanguageModelV4} from 'ai/test';

import {
  configFromCatalog,
  configFromCustom,
  DEFAULT_SMALL_MODELS,
  generateThreadTitle,
  memoryLimits,
  minimalReasoning,
  snapshotCatalog,
  titleModelConfig,
} from '../../src/index.ts';
import {cleanTitle} from '../../src/intelligence/models/thread-title.ts';

const catalog = snapshotCatalog();

test("titles with the provider's small model, on the thread model's credential and endpoint", () => {
  const thread = {
    ...configFromCatalog(catalog, 'openai', 'gpt-5.5')!,
    credentialId: 'c1',
    baseURL: 'https://x.test',
  };

  const title = titleModelConfig(catalog, thread);
  assert.equal(title.modelId, DEFAULT_SMALL_MODELS.openai);
  assert.equal(title.credentialId, 'c1');
  assert.equal(title.baseURL, 'https://x.test');
  assert.equal(title.effort, 'none');
});

test("titles Anthropic threads with the provider's small model at its lowest effort", () => {
  const title = titleModelConfig(
    catalog,
    configFromCatalog(catalog, 'anthropic', 'claude-sonnet-5-5')!,
  );

  assert.equal(title.modelId, DEFAULT_SMALL_MODELS.anthropic);
  assert.equal(title.reasoning?.via, 'effort');
  assert.equal(title.effort, 'low');
});

test('every default small model is in the catalog', () => {
  for (const [providerId, modelId] of Object.entries(DEFAULT_SMALL_MODELS))
    assert.ok(
      configFromCatalog(catalog, providerId, modelId),
      `${providerId}/${modelId}`,
    );
});

test('the default small models leave memory room to write and think', () => {
  const limits = (providerId: string, modelId: string) =>
    memoryLimits(
      titleModelConfig(
        catalog,
        configFromCatalog(catalog, providerId, modelId)!,
      ),
    );

  assert.deepEqual(limits('anthropic', 'claude-opus-4-6'), {
    maxOutput: 128_000,
    thinkingTokens: 10_000,
  });

  assert.deepEqual(limits('openai', 'gpt-5.5'), {
    maxOutput: 128_000,
    thinkingTokens: 0,
  });

  assert.deepEqual(limits('google', 'gemini-4-hydrogen'), {
    maxOutput: 65_536,
    thinkingTokens: 10_000,
  });
});

test("falls back to the thread's own model when the provider has no small one", () => {
  const custom = configFromCustom('custom/1', {
    name: 'Local',
    modelId: 'llama',
    adapter: 'openai-compatible',
    contextWindow: 8000,
    reasoning: 'toggle',
  });

  const title = titleModelConfig(catalog, custom);
  assert.equal(title.modelId, 'llama');
  assert.equal(title.effort, 'off');
});

test('cleans up what the model replies', () => {
  assert.equal(
    cleanTitle('"Fix login redirect bug."\n'),
    'Fix login redirect bug',
  );

  assert.equal(cleanTitle('Title: Add dark mode'), 'Add dark mode');
  assert.equal(
    cleanTitle('**Refactor settings store**\nBecause…'),
    'Refactor settings store',
  );

  assert.equal(cleanTitle('  \n'), null);
  assert.equal(cleanTitle('x'.repeat(80))?.length, 60);
});

test('generates a title from the first message', async () => {
  const model = new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [
        {type: 'text', text: JSON.stringify({title: 'Thread auto-titling'})},
      ],
      finishReason: {unified: 'stop', raw: 'stop'},
      usage: {
        inputTokens: {total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0},
        outputTokens: {total: 5, text: 5, reasoning: 0},
      },
      warnings: [],
    }),
  });

  assert.equal(
    await generateThreadTitle({
      model,
      message: 'Make a small model title my threads',
    }),
    'Thread auto-titling',
  );
});

test('minimal reasoning picks the level that thinks least', () => {
  const flash = configFromCatalog(catalog, 'google', 'gemini-3.6-flash')!;
  assert.equal(minimalReasoning(flash).effort, 'minimal');
  // Without a budget the model doesn't think at all.
  const haiku = configFromCatalog(catalog, 'anthropic', 'claude-haiku-4-5')!;
  assert.equal(minimalReasoning(haiku).reasoning, null);
});
