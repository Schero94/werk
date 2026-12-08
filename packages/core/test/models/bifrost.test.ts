import assert from 'node:assert/strict';
import {afterEach, describe, it} from 'node:test';

import {
  BIFROST_PROVIDER_ID,
  bifrostAdapterForModel,
  bifrostEndpointForAdapter,
  configFromBifrostModel,
  discoverBifrostModels,
  listProviders,
  normalizeBifrostGatewayURL,
  snapshotCatalog,
} from '../../src/index.js';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('Bifrost gateway helpers', () => {
  it('normalizes gateway URLs by stripping trailing slashes and API suffixes', () => {
    assert.equal(
      normalizeBifrostGatewayURL('https://bifrost.example.com/'),
      'https://bifrost.example.com',
    );

    assert.equal(
      normalizeBifrostGatewayURL('https://bifrost.example.com/openai/v1/'),
      'https://bifrost.example.com',
    );

    assert.equal(
      normalizeBifrostGatewayURL('https://bifrost.example.com/anthropic/v1'),
      'https://bifrost.example.com',
    );

    assert.equal(
      normalizeBifrostGatewayURL('https://bifrost.example.com/anthropic'),
      'https://bifrost.example.com',
    );

    assert.equal(
      normalizeBifrostGatewayURL('https://bifrost.example.com/v1'),
      'https://bifrost.example.com',
    );
  });

  it('routes Claude models to Anthropic, GPT/o-series to OpenAI, and others to OpenAI-compatible', () => {
    assert.equal(
      bifrostAdapterForModel('anthropic/claude-sonnet-4-6'),
      'anthropic',
    );

    assert.equal(bifrostAdapterForModel('claude-opus-4-6'), 'anthropic');
    assert.equal(bifrostAdapterForModel('openai/gpt-5.4'), 'openai');
    assert.equal(bifrostAdapterForModel('o3-mini'), 'openai');
    assert.equal(
      bifrostAdapterForModel('openrouter/google/gemini-2.5-pro'),
      'openai-compatible',
    );

    assert.equal(
      bifrostAdapterForModel('gemini/gemini-2.5-pro'),
      'openai-compatible',
    );
  });

  it('computes the adapter-specific Bifrost endpoint URL', () => {
    assert.equal(
      bifrostEndpointForAdapter('https://bifrost.example.com', 'anthropic'),
      'https://bifrost.example.com/anthropic/v1',
    );

    assert.equal(
      bifrostEndpointForAdapter(
        'https://bifrost.example.com/openai/v1',
        'openai',
      ),
      'https://bifrost.example.com/openai/v1',
    );

    assert.equal(
      bifrostEndpointForAdapter(
        'https://bifrost.example.com/',
        'openai-compatible',
      ),
      'https://bifrost.example.com/openai/v1',
    );
  });

  it('includes Bifrost in the pinned provider list', () => {
    const providers = listProviders(snapshotCatalog());
    const bifrost = providers.find(p => p.id === BIFROST_PROVIDER_ID);

    assert.ok(bifrost);
    assert.equal(bifrost.name, 'Bifrost');
    assert.equal(bifrost.adapter, 'openai-compatible');
    assert.equal(bifrost.baseURL, undefined);
  });

  it('builds a ModelConfig from a Bifrost model ID enriched from catalog metadata', () => {
    const catalog = snapshotCatalog();
    const claude = configFromBifrostModel(
      'anthropic/claude-sonnet-4-6',
      catalog,
    );

    assert.equal(claude.id, 'bifrost/anthropic/claude-sonnet-4-6');
    assert.equal(claude.providerId, BIFROST_PROVIDER_ID);
    assert.equal(claude.adapter, 'anthropic');
    assert.equal(claude.modelId, 'anthropic/claude-sonnet-4-6');
    assert.ok(claude.contextWindow >= 200_000);

    const unknown = configFromBifrostModel('custom-lab/my-model-1', catalog);
    assert.equal(unknown.adapter, 'openai-compatible');
    assert.equal(unknown.contextWindow, 200_000);
  });

  it('discovers allowed models from /openai/v1/models and filters non-chat models', async () => {
    let seenUrl = '';
    let seenHeaders: Record<string, string> = {};

    globalThis.fetch = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      seenUrl = String(input);
      seenHeaders = (init?.headers as Record<string, string>) ?? {};

      return new Response(
        JSON.stringify({
          data: [
            {id: 'anthropic/claude-sonnet-4-6'},
            {id: 'openai/gpt-5.4'},
            {id: 'openai/text-embedding-3-large'},
            {id: 'openai/whisper-1'},
            {id: 'anthropic/claude-sonnet-4-6'},
          ],
        }),
        {status: 200, headers: {'content-type': 'application/json'}},
      );
    }) as typeof fetch;

    const models = await discoverBifrostModels(
      'https://bifrost.example.com/',
      'sk-bf-test-key',
      snapshotCatalog(),
    );

    assert.equal(seenUrl, 'https://bifrost.example.com/openai/v1/models');
    assert.equal(seenHeaders.Authorization, 'Bearer sk-bf-test-key');
    assert.equal(seenHeaders['x-bf-vk'], 'sk-bf-test-key');

    assert.deepEqual(models.map(m => m.id).sort(), [
      'anthropic/claude-sonnet-4-6',
      'openai/gpt-5.4',
    ]);

    assert.equal(
      models.find(m => m.id === 'anthropic/claude-sonnet-4-6')?.lab,
      'anthropic',
    );

    assert.equal(models.find(m => m.id === 'openai/gpt-5.4')?.lab, 'openai');
  });
});
