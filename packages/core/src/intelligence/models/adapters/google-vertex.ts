import {createVertex} from '@ai-sdk/google-vertex';

import type {Adapter} from './adapter.ts';
import {guardedFetch} from './request-guard.ts';

export const googleVertex: Adapter = {
  create: (id, {apiKey, baseURL, project, location}) =>
    createVertex({
      ...(apiKey ? {apiKey} : {project, location}),
      baseURL,
      fetch: guardedFetch,
    })(id),
};
