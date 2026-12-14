import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  mkdirSync,
  rmdirSync,
} from 'node:fs';
import {join} from 'node:path';

// Integer tenths of a microdollar. Reserve more than the maximum charge for
// 1M input tokens (even 1-hour writes) plus 128K output, regardless of SDK caps.
const limit = 2_000_000_000;
const reserve = 110_000_000;
const endpoint =
  'https://aiplatform.googleapis.com/v1/projects/instance-ai-494613/locations/global/publishers/anthropic/models/claude-opus-5-5:streamRawPredict';

function tokens(n: unknown): number {
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0)
    throw Error('Invalid token count');

  return n;
}

// Google Cloud Model Garden partner pricing, global, standard, 2026-12-13.
export function charge(stream: string): number {
  const events = stream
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
  const usage = {...first, ...deltas.at(-1).usage};
  const input = tokens(usage.input_tokens),
    read = tokens(usage.cache_read_input_tokens),
    write = tokens(usage.cache_creation_input_tokens);

  const output = tokens(deltas.at(-1).usage.output_tokens);
  if (input + read + write > 1_000_000 || output > 128000 || output === 0)
    throw Error('Unexpected model usage');
  const short = tokens(usage.cache_creation?.ephemeral_5m_input_tokens ?? 0);
  if (short > write) throw Error('Invalid cache usage');

  return (
    input * 40 + read * 2 + short * 50 + (write - short) * 80 + output * 200
  );
}

export const guardedFetch: typeof fetch = async (input, init) => {
  const dir = process.env.TB41_BUDGET_DIR;
  if (!dir || process.env.TB41_LIVE !== 'instance-ai-494613')
    throw Error('Paid requests disabled');
  const uncapped = existsSync(join(dir, 'uncapped'));
  const request = JSON.parse(String(init?.body));
  if (
    String(input) !== endpoint ||
    init?.method !== 'POST' ||
    (uncapped ? request.max_tokens > 128000 : request.max_tokens !== 16384) ||
    request.output_config?.effort !== 'max' ||
    request.tools?.length !== 1 ||
    request.tools[0].name !== 'shell' ||
    request.tools[0].type ||
    request.service_tier ||
    request.speed
  )
    throw Error('Unexpected Vertex request: ' + String(input));
  const lock = join(dir, 'active'),
    ledger = join(dir, 'budget.json');

  function save(value: object) {
    writeFileSync(ledger + '.tmp', JSON.stringify(value) + '\n', {flush: true});
    renameSync(ledger + '.tmp', ledger);
  }

  if (uncapped) {
    const result = await fetch(input, {...init, redirect: 'error'});
    if (!result.ok || !result.body) return result;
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
          const cost = charge(raw);
          const old = JSON.parse(readFileSync(ledger, 'utf8'));
          save({
            spent: tokens(old.spent) + cost,
            calls: tokens(old.calls) + 1,
            pending: false,
          });
        } catch {
          // Leave ledger intact on incomplete/aborted stream when uncapped.
        }
      },
    });

    return new Response(result.body.pipeThrough(tee), {
      status: result.status,
      statusText: result.statusText,
      headers: result.headers,
    });
  }

  mkdirSync(lock);

  try {
    const old = JSON.parse(readFileSync(ledger, 'utf8'));
    const spent = tokens(old.spent),
      calls = tokens(old.calls);

    if (old.pending !== false || spent + reserve > limit)
      throw Error('Budget exhausted or pending request');
    save({spent: spent + reserve, calls: calls + 1, pending: true});
    // Buffer one response so an interrupted or ambiguous call stops the entire run.
    const result = await fetch(input, {...init, redirect: 'error'});
    if (!result.ok) throw Error('Vertex HTTP ' + result.status);
    const stream = await result.text();
    const cost = charge(stream);
    save({spent: spent + cost, calls: calls + 1, pending: false});

    return new Response(stream, {
      headers: {'content-type': 'text/event-stream'},
    });
  } finally {
    rmdirSync(lock);
  }
};
