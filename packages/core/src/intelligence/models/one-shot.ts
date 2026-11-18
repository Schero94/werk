import {generateText, Output, type LanguageModel} from 'ai';
import type {z} from 'zod';

import type {ProviderOptions} from './model-config.ts';

/**
 * One structured answer from a model, for a quick job that needs no tools: null when it gave nothing usable.
 * Capped at 4000 output tokens and 90 seconds unless told otherwise; `null` for either lifts it, as a thread's own
 * turns have no cap. The schema must keep every field required (use `.nullable()`, not `.optional()`): OpenAI's
 * structured output refuses a schema with an optional field.
 */
export async function askModel<T extends z.ZodType>(opts: {
  model: LanguageModel;
  providerOptions?: ProviderOptions;
  system: string;
  prompt: string;
  name: string;
  schema: T;
  abortSignal?: AbortSignal;
  maxOutputTokens?: number | null;
  timeoutMs?: number | null;
}): Promise<z.infer<T> | null> {
  const timeout = opts.timeoutMs === undefined ? 90_000 : opts.timeoutMs;

  const {output} = await generateText({
    model: opts.model,
    providerOptions: opts.providerOptions,
    system: opts.system,
    prompt: opts.prompt,
    output: Output.object({name: opts.name, schema: opts.schema}),
    maxOutputTokens:
      opts.maxOutputTokens === undefined
        ? 4000
        : (opts.maxOutputTokens ?? undefined),
    abortSignal:
      opts.abortSignal ??
      (timeout === null ? undefined : AbortSignal.timeout(timeout)),
  });

  return (output as z.infer<T> | undefined) ?? null;
}
