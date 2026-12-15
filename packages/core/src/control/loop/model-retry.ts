/**
 * When a failed model call is made again, and how long a single attempt may sit before any response starts.
 *
 * The AI SDK's own retries (3 tries, 2s and 4s apart) don't look at how long a try took and have no response timeout:
 * a provider that holds each request for minutes before answering 503 "high demand" made the user wait three times as
 * long with no feedback. Instead, each attempt has a first-response cap, only quick failures are retried (within a
 * short total window), and each retry surfaces a short reason for the UI's loading row.
 */

import {APICallError} from 'ai';

import {safetyPolicyError} from './safety.ts';

/** Wait before surfacing a "Waiting for response" status event on attempt 1. */
export const SLOW_WAIT_MS = 20_000;

/** Tries of one model call, the first included. */
export const MAX_MODEL_TRIES = 3;

/**
 * Longest one attempt may wait before the first stream part arrives (headers + first chunk). Long enough for slow
 * reasoning models to start thinking, short enough that a wedged provider doesn't hold the user for 10 minutes.
 */
export const FIRST_RESPONSE_TIMEOUT_MS = 90_000;

/** A try that took longer than this to fail isn't made again. */
export const FAST_FAILURE_MS = 30_000;

/** No retry starts this long after the first try did. */
const RETRY_WINDOW_MS = 60_000;

/** Delays before the 2nd and 3rd tries when the provider didn't say how long to wait (as the AI SDK's). */
const BACKOFF_MS = [2_000, 4_000] as const;

export interface ModelRetryDecision {
  retry: boolean;
  delayMs: number;
  /** Short label for the UI loading row, e.g. "503 overloaded". */
  reason?: string;
}

/**
 * Whether to make a failed call again. `tries` counts those made so far, `attemptMs` is how long the last one ran and
 * `elapsedMs` how long since the first one started.
 */
export function decideModelRetry(
  err: unknown,
  {
    tries,
    attemptMs,
    elapsedMs,
  }: {tries: number; attemptMs: number; elapsedMs: number},
): ModelRetryDecision {
  const no: ModelRetryDecision = {retry: false, delayMs: 0};

  if (tries >= MAX_MODEL_TRIES) return no;
  if (safetyPolicyError(err)) return no;
  if (!APICallError.isInstance(err) || !err.isRetryable) return no;
  if (attemptMs > FAST_FAILURE_MS) return no;

  const delayMs = retryDelay(err, BACKOFF_MS[tries - 1] ?? BACKOFF_MS[1]);

  if (elapsedMs + delayMs > RETRY_WINDOW_MS) return no;

  return {retry: true, delayMs, reason: shortRetryReason(err)};
}

/** Short, user-facing label for a retryable provider error, shown beside "Thinking…". */
export function shortRetryReason(err: APICallError): string {
  const status = err.statusCode;

  if (status === 429) return '429 rate limited';
  if (status === 503 || status === 529) return `${status} overloaded`;
  if (status === 408 || status === 504 || status === 522 || status === 524)
    return `${status} timed out`;
  if (status !== undefined && status >= 500) return `${status} server error`;

  return 'Connection error';
}

/** The wait the provider asked for in `retry-after-ms` or `retry-after`, when it's under a minute; else `backoff`. */
function retryDelay(err: APICallError, backoff: number): number {
  const headers = err.responseHeaders;

  if (!headers) return backoff;

  let ms: number | undefined;
  const afterMs = parseFloat(headers['retry-after-ms'] ?? '');

  if (!Number.isNaN(afterMs)) ms = afterMs;

  const after = headers['retry-after'];

  if (ms === undefined && after) {
    const seconds = parseFloat(after);

    ms = Number.isNaN(seconds)
      ? Date.parse(after) - Date.now()
      : seconds * 1000;
  }

  return ms !== undefined && !Number.isNaN(ms) && ms >= 0 && ms < 60_000
    ? Math.round(ms)
    : backoff;
}
