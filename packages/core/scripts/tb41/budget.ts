import {randomUUID} from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import {join} from 'node:path';

export const VERTEX_PROJECT = 'instance-ai-494613';
export const VERTEX_LOCATION = 'global';
const endpoint = `https://aiplatform.googleapis.com/v1/projects/${VERTEX_PROJECT}/locations/${VERTEX_LOCATION}/publishers/anthropic/models/claude-opus-5-5:streamRawPredict`;

export interface ModelRates {
  input: number;
  read: number;
  short: number;
  long: number;
  output: number;
}

// Google Cloud Model Garden partner pricing, global, standard, 2026-12-13 (tenths of a microdollar per token).
export const VERTEX_MODEL_RATES: Record<string, ModelRates> = {
  'claude-opus-5-5': {input: 40, read: 2, short: 50, long: 80, output: 200},
  'claude-sonnet-5-5': {input: 30, read: 3, short: 38, long: 60, output: 150},
  'claude-haiku-5-5': {input: 10, read: 1, short: 13, long: 20, output: 50},
};

export const ALLOWED_VERTEX_MODELS = new Set(Object.keys(VERTEX_MODEL_RATES));

function tokens(n: unknown): number {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0)
    throw Error('Invalid token count');

  return n;
}

interface UsageFields {
  input_tokens?: unknown;
  cache_read_input_tokens?: unknown;
  cache_creation_input_tokens?: unknown;
  output_tokens?: unknown;
  cache_creation?: {ephemeral_5m_input_tokens?: unknown};
}

function chargeUsage(usage: UsageFields, rates: ModelRates): number {
  const input = tokens(usage.input_tokens);
  const read = tokens(usage.cache_read_input_tokens ?? 0);
  const write = tokens(usage.cache_creation_input_tokens ?? 0);
  const output = tokens(usage.output_tokens);

  if (input + read + write > 1_000_000 || output > 128000 || output === 0)
    throw Error('Unexpected model usage');
  const short = tokens(usage.cache_creation?.ephemeral_5m_input_tokens ?? 0);
  if (short > write) throw Error('Invalid cache usage');

  return (
    input * rates.input +
    read * rates.read +
    short * rates.short +
    (write - short) * rates.long +
    output * rates.output
  );
}

/** Computes cost (in tenths of a microdollar) for an SSE stream or JSON response for a given Vertex Claude model. */
export function chargeForModel(
  modelId: string,
  payload: string,
  streaming = true,
): number {
  const rates = VERTEX_MODEL_RATES[modelId];
  if (!rates) throw Error('Unsupported Vertex model: ' + modelId);

  if (!streaming) {
    const body = JSON.parse(payload) as {usage?: UsageFields};
    if (!body.usage) throw Error('Missing usage in Vertex JSON response');

    return chargeUsage(body.usage, rates);
  }

  const events = payload
    .split(/\r?\n/)
    .filter(line => line.startsWith('data:'))
    .map(line => JSON.parse(line.slice(5)));

  const starts = events.filter(e => e.type === 'message_start');
  const deltas = events.filter(e => e.type === 'message_delta');

  if (
    starts.length !== 1 ||
    !deltas.length ||
    events.at(-1)?.type !== 'message_stop' ||
    events.some(e => e.type === 'error')
  )
    throw Error('Incomplete usage stream');
  const first = starts[0].message.usage;
  const usage: UsageFields = {...first, ...deltas.at(-1).usage};

  return chargeUsage(usage, rates);
}

// Google Cloud Model Garden partner pricing, global, standard, 2026-12-13.
export function charge(stream: string): number {
  return chargeForModel('claude-opus-5-5', stream, true);
}

export interface MeteredRequestOptions {
  modelId: string;
  streaming: boolean;
  url: string;
  init: RequestInit;
  budgetDir?: string;
  liveFlag?: string;
  upstreamFetch?: typeof fetch;
}

function recordSpend(dir: string, cost: number): void {
  mkdirSync(dir, {recursive: true});
  const ledger = join(dir, 'budget.json');
  const old = existsSync(ledger)
    ? (JSON.parse(readFileSync(ledger, 'utf8')) as {
        spent?: unknown;
        calls?: unknown;
      })
    : {spent: 0, calls: 0};

  const tmp = `${ledger}.${process.pid}.${randomUUID()}.tmp`;
  writeFileSync(
    tmp,
    JSON.stringify({
      spent: tokens(old.spent ?? 0) + cost,
      calls: tokens(old.calls ?? 0) + 1,
    }) + '\n',
    {flush: true},
  );

  renameSync(tmp, ledger);
}

/**
 * Forwards a Vertex Anthropic request concurrently with live SSE pass-through.
 * When `budgetDir` (or `TB41_BUDGET_DIR`) is set, records spend to `budget.json` on stream flush without locking.
 */
export async function meterVertexRequest(
  opts: MeteredRequestOptions,
): Promise<Response> {
  const dir = opts.budgetDir ?? process.env.TB41_BUDGET_DIR;
  const live = opts.liveFlag ?? process.env.TB41_LIVE;
  const doFetch = opts.upstreamFetch ?? fetch;

  if (live !== VERTEX_PROJECT) throw Error('Paid requests disabled');
  if (!ALLOWED_VERTEX_MODELS.has(opts.modelId))
    throw Error('Unexpected Vertex model: ' + opts.modelId);

  const result = await doFetch(opts.url, {...opts.init, redirect: 'error'});
  if (!dir || !result.ok || !result.body) return result;

  const decoder = new TextDecoder();
  let raw = '';
  const tee = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      raw += decoder.decode(chunk, {stream: true});
      controller.enqueue(chunk);
    },
    flush() {
      raw += decoder.decode();

      try {
        const cost = chargeForModel(opts.modelId, raw, opts.streaming);
        recordSpend(dir, cost);
      } catch {
        // Leave ledger intact on incomplete/aborted stream.
      }
    },
  });

  return new Response(result.body.pipeThrough(tee), {
    status: result.status,
    statusText: result.statusText,
    headers: result.headers,
  });
}

export const guardedFetch: typeof fetch = async (input, init) => {
  const dir = process.env.TB41_BUDGET_DIR;
  if (process.env.TB41_LIVE !== VERTEX_PROJECT)
    throw Error('Paid requests disabled');
  const request = JSON.parse(String(init?.body));

  if (
    String(input) !== endpoint ||
    init?.method !== 'POST' ||
    request.max_tokens > 128000 ||
    request.output_config?.effort !== 'max' ||
    request.tools?.length !== 1 ||
    request.tools[0].name !== 'shell' ||
    request.tools[0].type ||
    request.service_tier ||
    request.speed
  )
    throw Error('Unexpected Vertex request: ' + String(input));

  return meterVertexRequest({
    modelId: 'claude-opus-5-5',
    streaming: true,
    url: String(input),
    init: init ?? {},
    budgetDir: dir,
    liveFlag: process.env.TB41_LIVE,
  });
};
