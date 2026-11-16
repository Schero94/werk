import type {Observation, StepUsage} from '@n8n-loop/protocol';
import type {LanguageModel} from 'ai';

import type {MEMORY_EVENT} from '../../shared/constants.ts';
import type {ProviderOptions} from '../models/model-config.ts';
import type {DurableCandidate} from './long-term.ts';

/** The marks the memory leaves on the history; shared with the apps that show them. */
export type {Observation, Resume} from '@n8n-loop/protocol';

/**
 * What the Observer and the Reflector write: the log, and their hints for continuing. The working set is the
 * Observer's alone; the Reflector leaves it as it is.
 */
export type Memory = Pick<
  Observation,
  'observations' | 'tokens' | 'currentTask' | 'suggestedResponse' | 'workingSet'
>;

/** The model the Observer and the Reflector run on. */
export interface MemoryModel {
  /** The model's id, e.g. "anthropic/claude-haiku-4-5", so what it costs can be priced; absent when unknown. */
  id?: string;
  model: LanguageModel;
  providerOptions?: ProviderOptions;
  /** Its context window in tokens, so what it's sent fits; when absent, it's taken to fit whatever the thread's does. */
  contextWindow?: number;
}

/** The Observer's call and the Reflector's, when it ran, summed. */
export type MemoryUsage = StepUsage;

/** What the session reports about its memory, e.g. for logging what observations cost and save. */
export type MemoryEvent =
  | {
      type: typeof MEMORY_EVENT.observed;
      covers: number;
      durationMs: number;
      tokens: number;
      reflected: boolean;
      usage: MemoryUsage;
      /** Facts the Observer found worth keeping beyond the thread, for the host to propose to long-term memory. */
      durable: DurableCandidate[];
    }
  | {
      type: typeof MEMORY_EVENT.resumed;
      from: number;
      observation: number;
      idleMs: number;
      changed: string[];
    }
  | {
      type: typeof MEMORY_EVENT.failed;
      error: string;
      durationMs: number;
      /** How many messages it was writing up. */
      messages: number;
      /** Failures in a row, this one included. */
      failures: number;
    };
