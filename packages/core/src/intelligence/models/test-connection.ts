import {APICallError, generateText, type LanguageModel} from 'ai';

import type {ProviderOptions} from './model-config.ts';

/** A bounded, standalone call: no conversation history, tools, automatic retries or transcript events. */
export async function testModelConnection(opts: {
  model: LanguageModel;
  providerOptions?: ProviderOptions;
  abortSignal?: AbortSignal;
}): Promise<void> {
  const signal = opts.abortSignal ?? AbortSignal.timeout(30_000);

  try {
    signal.throwIfAborted();
    const result = await generateText({
      model: opts.model,
      providerOptions: opts.providerOptions,
      prompt: 'Reply with OK.',
      maxOutputTokens: 32,
      maxRetries: 0,
      abortSignal: signal,
    });

    signal.throwIfAborted();
    if (result.finishReason === 'error')
      throw new Error('Connection test failed.');
  } catch (err) {
    // Provider errors can echo request data, including the key. Only safe, actionable text leaves this call.
    if (signal.aborted)
      throw new Error('The connection test timed out. Try again.');

    if (APICallError.isInstance(err)) {
      switch (err.statusCode) {
        case 401:
        case 403:
          throw new Error(
            "The provider didn't accept this API key. Check it and try again.",
          );
        case 404:
          throw new Error(
            "This model isn't available with this key. Check the model in Settings.",
          );
        case 429:
          throw new Error(
            'The provider is rate-limiting requests or out of credits. Check your account or try later.',
          );
      }

      if (err.statusCode && err.statusCode >= 500)
        throw new Error('The provider is unavailable right now. Try again.');
    }

    throw new Error(
      "Couldn't complete the connection test. Check your connection and model settings, then try again.",
    );
  }
}
