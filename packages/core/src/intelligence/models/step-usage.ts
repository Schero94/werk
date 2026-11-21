import type {StepUsage} from '@n8n-loop/protocol';
import type {LanguageModelUsage} from 'ai';

/** A call's tokens as the usage page counts them; input includes the cached tokens, as in `context.updated`. */
export function stepUsage(u: LanguageModelUsage): StepUsage {
  return {
    inputTokens: u.inputTokens ?? 0,
    outputTokens: u.outputTokens ?? 0,
    cacheReadTokens: u.inputTokenDetails?.cacheReadTokens ?? 0,
    cacheWriteTokens: u.inputTokenDetails?.cacheWriteTokens ?? 0,
  };
}
