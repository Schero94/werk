import {createOpenAICompatible} from '@ai-sdk/openai-compatible';

import type {Adapter} from './adapter.ts';
import {guardedFetch} from './request-guard.ts';

export const openaiCompatible: Adapter = {
  create(id, {apiKey, baseURL, providerName}) {
    if (!baseURL) throw new Error(`${providerName} needs a base URL.`);

    return createOpenAICompatible({
      name: 'openaiCompatible',
      apiKey,
      baseURL,
      fetch: guardedFetch,
    })(id);
  },
};
