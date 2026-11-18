import {generateText, Output, type LanguageModel} from 'ai';
import type {z} from 'zod';

import type {ProviderOptions} from './model-config.ts';

/** One structured answer from a model, for a quick job that needs no tools: null when it gave nothing usable. */
export async function askModel<T extends z.ZodType>(opts: {
  model: LanguageModel;
  providerOptions?: ProviderOptions;
  system: string;
  prompt: string;
  name: string;
  schema: T;
  abortSignal?: AbortSignal;
}): Promise<z.infer<T> | null> {
  const {output} = await generateText({
    model: opts.model,
    providerOptions: opts.providerOptions,
    system: opts.system,
    prompt: opts.prompt,
    output: Output.object({name: opts.name, schema: opts.schema}),
    maxOutputTokens: 4000,
    abortSignal: opts.abortSignal ?? AbortSignal.timeout(90_000),
  });

  return (output as z.infer<T> | undefined) ?? null;
}
