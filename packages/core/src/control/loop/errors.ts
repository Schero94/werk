import {APICallError, RetryError} from 'ai';

import {errorMessage} from '../../shared/errors.ts';

/** Errors a sandbox raises about itself carry `source: 'sandbox'` (see `SandboxError` in @n8n-loop/sandbox). */
export function errorSource(err: unknown): 'sandbox' | undefined {
  return (err as {source?: unknown} | null)?.source === 'sandbox'
    ? 'sandbox'
    : undefined;
}

/**
 * Whether the provider refused the request over thinking sent back to it: Anthropic's 400 for a block whose signature
 * no longer matches what comes before it.
 */
export function staleThinking(err: unknown): boolean {
  if (RetryError.isInstance(err)) err = err.lastError;

  return (
    APICallError.isInstance(err) &&
    err.statusCode === 400 &&
    /thinking/i.test(err.message) &&
    /signature|bound to a different conversation/i.test(err.message)
  );
}

/**
 * What a failed turn shows. The AI SDK's own messages are about its internals ("Failed to process successful response"
 * means the provider answered 200 but the stream broke or couldn't be parsed), so model call errors get a plain reason
 * and the underlying cause, kept short.
 */
export function turnErrorMessage(err: unknown): string {
  // After retries the SDK wraps the last attempt's error.
  if (RetryError.isInstance(err)) err = err.lastError;
  if (!APICallError.isInstance(err)) return errorMessage(err);

  const cause = err.cause === undefined ? '' : errorMessage(err.cause);
  const detail = (cause || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  const withDetail = (text: string) =>
    detail && detail !== err.message ? `${text} (${detail})` : text;

  const status = err.statusCode;

  if (status === undefined || status < 300)
    return withDetail(
      'The connection to the model provider dropped mid-response.',
    );
  if (status === 401 || status === 403)
    return `The provider rejected the API key (${status}). Check it in Settings.`;
  if (status === 402 || status === 429)
    return `The provider is rate-limiting or out of credits (${status}): ${err.message}`;
  if (status === 413 || /context|too long|maximum.*tokens/i.test(err.message))
    return `The request was too large for the model (${status}): ${err.message}`;
  if (status >= 500)
    return `The provider had an error (${status}). Try again in a moment.`;

  return `The provider refused the request (${status}): ${err.message}`;
}
