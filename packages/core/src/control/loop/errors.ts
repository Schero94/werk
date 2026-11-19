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

/** How a failed model call went: how long it ran, and whether the model had sent anything and when it last did. */
export interface CallTiming {
  ms: number;
  /** Whether any of the reply had arrived. */
  received: boolean;
  /** Time since the last part of the reply arrived (or since the call started, when nothing did). */
  quietMs: number;
}

/** A model call's error, with how the call went, so the turn's error can say whether the model ever answered. */
export class ModelCallError extends Error {
  constructor(
    override readonly cause: unknown,
    readonly timing: CallTiming,
  ) {
    super(errorMessage(cause), {cause});
    this.name = 'ModelCallError';
  }
}

/** "45s", "5m", "5m 12s". */
function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);

  return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
}

/** The error and its causes, outermost first. */
function causes(err: unknown): unknown[] {
  const chain: unknown[] = [];

  for (let e = err; e !== undefined && e !== null && chain.length < 6;) {
    chain.push(e);
    const next = (e as {cause?: unknown}).cause;
    if (next === e) break;
    e = next;
  }

  return chain;
}

const codeOf = (e: unknown): string | undefined => {
  const code = (e as {code?: unknown} | null)?.code;

  return typeof code === 'string' ? code : undefined;
};

/**
 * What went wrong on the network, from the codes and messages Node's fetch (undici) and sockets give. `phase` is true
 * when the reason already says whether the model had answered.
 */
function networkReason(
  chain: unknown[],
): {text: string; phase?: boolean} | undefined {
  const codes = new Set(chain.map(codeOf).filter(Boolean));
  const text = chain.map(e => errorMessage(e)).join(' ');
  const host = chain
    .map(e => (e as {hostname?: unknown} | null)?.hostname)
    .find((h): h is string => typeof h === 'string');

  const at = host ? ` (${host})` : '';

  if (codes.has('UND_ERR_HEADERS_TIMEOUT') || /headers timeout/i.test(text))
    return {
      text: 'Timed out: the model provider never started answering',
      phase: true,
    };
  if (codes.has('UND_ERR_BODY_TIMEOUT') || /body timeout/i.test(text))
    return {
      text: 'Timed out: the model provider stopped sending mid-answer',
      phase: true,
    };
  if (
    codes.has('UND_ERR_CONNECT_TIMEOUT') ||
    codes.has('ETIMEDOUT') ||
    /connect timeout/i.test(text)
  )
    return {text: `Timed out connecting to the model provider${at}`};
  if (
    codes.has('ENOTFOUND') ||
    codes.has('EAI_AGAIN') ||
    codes.has('ECONNREFUSED') ||
    codes.has('ENETUNREACH')
  )
    return {text: `Couldn't reach the model provider${at}; check your network`};
  if (
    codes.has('UND_ERR_SOCKET') ||
    codes.has('ECONNRESET') ||
    codes.has('EPIPE') ||
    /\bterminated\b|other side closed|socket hang up/i.test(text)
  )
    return {text: 'The model provider closed the connection'};

  return undefined;
}

/** Where the call was when it failed: "after 5m with no reply", "after 6m; the reply stopped 5m before". */
function timingText(t: CallTiming | undefined, phase = false): string {
  if (!t) return '';
  if (phase) return ` after ${duration(t.ms)}`;
  if (!t.received) return ` after ${duration(t.ms)} with no reply`;
  // A reply that broke off right away says nothing about waiting.
  if (t.quietMs < 5_000) return ` after ${duration(t.ms)}, mid-reply`;

  return ` after ${duration(t.ms)}; nothing had arrived for the last ${duration(t.quietMs)}`;
}

/** The innermost cause's message, on one line and short, when it adds to `known`. */
function rootDetail(chain: unknown[], known: string): string {
  const last = chain.at(-1);
  const code = codeOf(last);
  const text = errorMessage(last).replace(/\s+/g, ' ').trim().slice(0, 200);
  const detail = code && !text.includes(code) ? `${text} [${code}]` : text;

  return detail && !known.includes(text) ? detail : '';
}

/** The provider's own message from an error response, when the body carries one. */
function providerMessage(err: APICallError): string {
  const data = err.data as
    | {error?: {message?: unknown}; message?: unknown}
    | undefined;

  const fromData = data?.error?.message ?? data?.message;

  if (typeof fromData === 'string' && fromData.trim()) return fromData.trim();

  return err.message;
}

/**
 * What a failed turn shows. The AI SDK's own messages are about its internals ("Failed to process successful response"
 * means the provider answered 200 but the stream broke or couldn't be parsed), so model call errors get a plain reason,
 * how long the call ran and whether the model had answered, and the underlying cause, kept short.
 */
export function turnErrorMessage(err: unknown): string {
  let timing: CallTiming | undefined;

  if (err instanceof ModelCallError) {
    timing = err.timing;
    err = err.cause;
  }

  // After retries the SDK wraps the last attempt's error.
  const retries = RetryError.isInstance(err) ? err.errors.length : 0;
  if (RetryError.isInstance(err)) err = err.lastError;

  const chain = causes(err);
  const network = networkReason(chain);
  const when = timingText(timing, network?.phase);
  const tries = retries > 1 ? ` (tried ${retries} times)` : '';
  const sentence = (text: string, detail = '') =>
    `${text}${when}${tries}.${detail ? ` ${detail}` : ''}`;

  if (network) {
    const reason = sentence(network.text);
    const detail = rootDetail(chain, reason);

    return detail ? `${reason} (${detail})` : reason;
  }

  if (!APICallError.isInstance(err)) {
    // A plain error from the model call (a stream that broke, say) still gets its timing.
    return timing
      ? sentence('The model call failed', errorMessage(err))
      : errorMessage(err);
  }

  const status = err.statusCode;

  if (status === undefined || status < 300) {
    const reason = sentence(
      'The connection to the model provider dropped mid-response',
    );

    const detail = rootDetail(chain.slice(1), reason);

    return detail ? `${reason} (${detail})` : reason;
  }

  return statusMessage(status, providerMessage(err), sentence);
}

/** What an error response from the provider means, by its status. */
function statusMessage(
  status: number,
  said: string,
  sentence: (text: string, detail?: string) => string,
): string {
  if (status === 401 || status === 403)
    return `The provider rejected the API key (${status}). Check it in Settings.`;
  if (status === 402 || status === 429)
    return `The provider is rate-limiting or out of credits (${status}): ${said}`;
  if (status === 408 || status === 504 || status === 522 || status === 524)
    return sentence(`The model provider timed out (${status})`, said);
  if (status === 413 || /context|too long|maximum.*tokens/i.test(said))
    return `The request was too large for the model (${status}): ${said}`;
  if (status >= 500)
    return sentence(
      `The provider had an error (${status})`,
      `${said}${/[.!?]$/.test(said) ? '' : '.'} Try again in a moment.`,
    );

  return `The provider refused the request (${status}): ${said}`;
}
