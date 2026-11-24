import {createOpenAI} from '@ai-sdk/openai';

import type {Adapter} from './adapter.ts';
import {guardedFetch} from './request-guard.ts';

export const openai: Adapter = {
  create: (id, {apiKey, baseURL}) =>
    createOpenAI({apiKey, baseURL, fetch: guardedFetch})(id),
};
