import {createGoogleGenerativeAI} from '@ai-sdk/google';

import type {Adapter} from './adapter.ts';
import {guardedFetch} from './request-guard.ts';

export const google: Adapter = {
  create: (id, {apiKey, baseURL}) =>
    createGoogleGenerativeAI({apiKey, baseURL, fetch: guardedFetch})(id),
};
