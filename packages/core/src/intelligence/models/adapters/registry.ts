import type {AdapterId} from '@n8n-loop/protocol';

import type {Adapter} from './adapter.ts';
import {anthropic} from './anthropic.ts';
import {openaiCompatible} from './openai-compatible.ts';
import {openai} from './openai.ts';

export const adapters: Record<AdapterId, Adapter> = {
  anthropic,
  openai,
  'openai-compatible': openaiCompatible,
};
