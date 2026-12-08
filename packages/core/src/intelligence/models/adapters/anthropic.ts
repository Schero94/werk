import {createAnthropic} from '@ai-sdk/anthropic';

import type {Adapter} from './adapter.ts';
import {guardedFetch} from './request-guard.ts';

export const anthropic: Adapter = {
  create: (id, {apiKey, baseURL, headers}) =>
    createAnthropic({apiKey, baseURL, headers, fetch: guardedFetch})(id),
};
