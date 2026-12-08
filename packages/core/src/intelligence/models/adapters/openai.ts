import {createOpenAI} from '@ai-sdk/openai';

import type {Adapter} from './adapter.ts';
import {guardedFetch} from './request-guard.ts';

export const openai: Adapter = {
  create: (id, {apiKey, baseURL, headers}) =>
    createOpenAI({apiKey, baseURL, headers, fetch: guardedFetch})(id),
};
