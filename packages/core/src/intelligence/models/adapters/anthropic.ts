import {createAnthropic} from '@ai-sdk/anthropic';

import type {Adapter} from './adapter.ts';
import {guardedFetch} from './request-guard.ts';

export const anthropic: Adapter = {
  create: (id, {apiKey, baseURL}) =>
    createAnthropic({apiKey, baseURL, fetch: guardedFetch})(id),
};
