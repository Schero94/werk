/**
 * Central privacy scrubbing applied before any telemetry provider sees an event
 * or error. Strips local home directories, redacts secret-looking tokens, and
 * drops forbidden property keys as defense-in-depth.
 */

import type {
  AiEmbeddingEvent,
  AiGenerationEvent,
  AiMessage,
  AiSpanEvent,
  AiTraceEvent,
} from './ai.ts';

const SECRET_KEYS = new Set([
  'apikey',
  'api_key',
  'token',
  'access_token',
  'refresh_token',
  'secret',
  'password',
  'authorization',
  'cookie',
]);

const FORBIDDEN_KEYS = new Set([
  'prompt',
  'prompts',
  'message',
  'messages',
  'content',
  'code',
  'diff',
  'patch',
  'apikey',
  'api_key',
  'token',
  'access_token',
  'refresh_token',
  'secret',
  'password',
  'authorization',
  'cookie',
  'filepath',
  'file_path',
  'path',
  'cwd',
  'repopath',
  'repo_path',
  'stdout',
  'stderr',
  'args',
  'arguments',
  'body',
]);

const HOME_PATH_PATTERNS: Array<[RegExp, string]> = [
  [/\/Users\/[^/\s:'"]+/g, '<home>'],
  [/\/home\/[^/\s:'"]+/g, '<home>'],
  [/[A-Za-z]:\\Users\\[^\\\s:'"]+/g, '<home>'],
];

const SECRET_PATTERNS: Array<[RegExp, string]> = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{12,}/gi, 'Bearer <redacted>'],
  [/\bsk-ant-[A-Za-z0-9_-]{12,}/g, '<redacted>'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '<redacted>'],
  [/\bph[cx]_[A-Za-z0-9_-]{16,}/g, '<redacted>'],
  [/\bgh[pousr]_[A-Za-z0-9]{16,}/g, '<redacted>'],
  [/\bgithub_pat_[A-Za-z0-9_]{16,}/g, '<redacted>'],
  [/\bxox[baprs]-[A-Za-z0-9-]{12,}/g, '<redacted>'],
  [/\bAIza[0-9A-Za-z_-]{20,}/g, '<redacted>'],
];

export function scrubString(value: string): string {
  let out = value;

  for (const [pattern, replacement] of HOME_PATH_PATTERNS) {
    out = out.replace(pattern, replacement);
  }

  for (const [pattern, replacement] of SECRET_PATTERNS) {
    out = out.replace(pattern, replacement);
  }

  return out;
}

const MAX_SCRUB_DEPTH = 10;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const proto = Object.getPrototypeOf(value) as unknown;

  return proto === Object.prototype || proto === null;
}

function scrubValue(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
): unknown {
  if (typeof value === 'string') return scrubString(value);

  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
  ) {
    return value;
  }

  if (value === undefined || depth >= MAX_SCRUB_DEPTH) return undefined;

  if (Array.isArray(value)) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const out: unknown[] = [];

    for (const item of value) {
      const scrubbed = scrubValue(item, seen, depth + 1);
      if (scrubbed !== undefined) out.push(scrubbed);
    }

    return out;
  }

  if (isPlainObject(value)) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const out: Record<string, unknown> = {};

    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;
      if (FORBIDDEN_KEYS.has(k.toLowerCase())) continue;
      const scrubbed = scrubValue(v, seen, depth + 1);
      if (scrubbed !== undefined) out[k] = scrubbed;
    }

    return out;
  }

  return undefined;
}

export function scrubProperties(
  properties: Record<string, unknown>,
): Record<string, unknown> {
  const seen = new WeakSet<object>();
  seen.add(properties);
  const clean: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(properties)) {
    if (value === undefined) continue;
    if (FORBIDDEN_KEYS.has(key.toLowerCase())) continue;
    const scrubbed = scrubValue(value, seen, 1);

    if (scrubbed !== undefined) {
      clean[key] = scrubbed;
    }
  }

  return clean;
}

export function scrubError(error: unknown): Error {
  if (error instanceof Error) {
    const safe = new Error(scrubString(error.message));
    safe.name = error.name || 'Error';

    if (error.stack) {
      safe.stack = scrubString(error.stack);
    }

    return safe;
  }

  const message =
    typeof error === 'string'
      ? scrubString(error)
      : scrubString(String(error ?? 'Unknown error'));

  const safe = new Error(message);
  safe.name = 'Error';

  return safe;
}

const MAX_AI_STRING_CHARS = 32_768;
const MAX_AI_DEPTH = 12;

function truncateAiString(value: string): string {
  const scrubbed = scrubString(value);
  if (scrubbed.length <= MAX_AI_STRING_CHARS) return scrubbed;

  return `${scrubbed.slice(0, MAX_AI_STRING_CHARS)}… [truncated]`;
}

/**
 * Scrubs AI observability payloads (prompts, outputs, tool I/O):
 * - Redacts home directory paths and secret tokens in all strings
 * - Drops secret-named keys (api_key, token, password, authorization, etc.)
 * - Preserves message structure (`role`, `content`, `arguments`, etc.)
 * - Truncates oversized strings so events stay within ingestion limits
 */
export function scrubAiValue(
  value: unknown,
  seen: WeakSet<object> = new WeakSet(),
  depth = 0,
): unknown {
  if (typeof value === 'string') return truncateAiString(value);

  if (
    typeof value === 'number' ||
    typeof value === 'boolean' ||
    value === null
  ) {
    return value;
  }

  if (value === undefined || depth >= MAX_AI_DEPTH) return undefined;

  if (Array.isArray(value)) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const out: unknown[] = [];

    for (const item of value) {
      const scrubbed = scrubAiValue(item, seen, depth + 1);
      if (scrubbed !== undefined) out.push(scrubbed);
    }

    return out;
  }

  if (isPlainObject(value)) {
    if (seen.has(value)) return undefined;
    seen.add(value);
    const out: Record<string, unknown> = {};

    for (const [k, v] of Object.entries(value)) {
      if (v === undefined) continue;

      if (SECRET_KEYS.has(k.toLowerCase())) {
        out[k] = '<redacted>';
        continue;
      }

      const scrubbed = scrubAiValue(v, seen, depth + 1);
      if (scrubbed !== undefined) out[k] = scrubbed;
    }

    return out;
  }

  return undefined;
}

function scrubAiMessages(
  messages: AiMessage[] | undefined,
): AiMessage[] | undefined {
  if (!messages) return undefined;

  return scrubAiValue(messages) as AiMessage[] | undefined;
}

export function scrubAiGeneration(event: AiGenerationEvent): AiGenerationEvent {
  return {
    ...event,
    ...(event.input ? {input: scrubAiMessages(event.input)} : {}),
    ...(event.output ? {output: scrubAiMessages(event.output)} : {}),
    ...(event.error !== undefined ? {error: scrubString(event.error)} : {}),
    ...(event.baseUrl !== undefined
      ? {baseUrl: scrubString(event.baseUrl)}
      : {}),
    ...(event.properties
      ? {properties: scrubProperties(event.properties)}
      : {}),
  };
}

export function scrubAiTrace(event: AiTraceEvent): AiTraceEvent {
  return {
    ...event,
    ...(event.inputState !== undefined
      ? {inputState: scrubAiValue(event.inputState)}
      : {}),
    ...(event.outputState !== undefined
      ? {outputState: scrubAiValue(event.outputState)}
      : {}),
    ...(event.error !== undefined ? {error: scrubString(event.error)} : {}),
    ...(event.properties
      ? {properties: scrubProperties(event.properties)}
      : {}),
  };
}

export function scrubAiSpan(event: AiSpanEvent): AiSpanEvent {
  return {
    ...event,
    ...(event.inputState !== undefined
      ? {inputState: scrubAiValue(event.inputState)}
      : {}),
    ...(event.outputState !== undefined
      ? {outputState: scrubAiValue(event.outputState)}
      : {}),
    ...(event.error !== undefined ? {error: scrubString(event.error)} : {}),
    ...(event.properties
      ? {properties: scrubProperties(event.properties)}
      : {}),
  };
}

export function scrubAiEmbedding(event: AiEmbeddingEvent): AiEmbeddingEvent {
  return {
    ...event,
    ...(event.input !== undefined
      ? {
          input: Array.isArray(event.input)
            ? event.input.map(truncateAiString)
            : truncateAiString(event.input),
        }
      : {}),
    ...(event.error !== undefined ? {error: scrubString(event.error)} : {}),
    ...(event.baseUrl !== undefined
      ? {baseUrl: scrubString(event.baseUrl)}
      : {}),
    ...(event.properties
      ? {properties: scrubProperties(event.properties)}
      : {}),
  };
}
