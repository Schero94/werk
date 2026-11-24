import {AsyncLocalStorage} from 'node:async_hooks';

import type {
  JSONObject,
  LanguageModelV4Middleware,
  LanguageModelV4StreamPart,
  LanguageModelV4Usage,
  SharedV4ProviderMetadata,
} from '@ai-sdk/provider';
import type {
  CallCost,
  CallUsage,
  ModelPrice,
  UsageFeature,
  UsageRecord,
} from '@n8n-loop/protocol';

import type {ModelConfig} from '../model-config.ts';
import {addCallUsage, addCosts, callUsage, priceCall} from './price.ts';

/** What a model call is for and whose it is, so the ledger can say where spend went. */
export interface UsageTags {
  feature?: UsageFeature;
  threadId?: string;
  projectId?: string;
  /** The subagent making the calls. */
  agentId?: string;
  /** The bot the calls are for. */
  botId?: string;
}

/** Where metered calls go, and the prices they're charged at. The host installs one with `setUsageMeter`. */
export interface UsageMeter {
  /** The model's rates now, from the catalog; null when none are listed (custom models). */
  priceOf(config: ModelConfig): ModelPrice | null;
  /** Called once per call, when it ends. Must not throw. */
  record(record: UsageRecord): void;
}

const scope = new AsyncLocalStorage<UsageTags>();
let meter: UsageMeter | undefined;

/** Installs where every model call made from now on is recorded. Pass undefined to stop recording. */
export function setUsageMeter(next: UsageMeter | undefined): void {
  meter = next;
}

/**
 * Runs `fn` with model calls it starts tagged: with what they're for, and whose they are. Tags nest: an inner scope
 * keeps the outer one's thread and replaces only what it names. Start a call inside the scope; the async work it
 * leads to (each step of a multi-step stream) stays tagged.
 */
export function withUsage<T>(tags: UsageTags, fn: () => T): T {
  return scope.run({...scope.getStore(), ...tags}, fn);
}

/** The tags of the scope this runs in. */
export function usageTags(): UsageTags {
  return {...scope.getStore()};
}

/** Where the meter leaves a call's usage and cost on its result, for callers that show them. */
const KEY = 'n8n-loop';

export interface Metered {
  usage: CallUsage | null;
  cost: CallCost | null;
}

/** A call's metered usage, read off the provider metadata of a step (or a whole result, for one-step calls). */
export function metered(
  providerMetadata: SharedV4ProviderMetadata | undefined,
): Metered | undefined {
  const m = providerMetadata?.[KEY] as unknown as Metered | undefined;

  return m && typeof m === 'object' ? m : undefined;
}

/** What several calls (a result's steps) used and cost together. */
export function meteredSteps(
  steps: readonly {providerMetadata?: SharedV4ProviderMetadata}[],
): Metered & {calls: number} {
  let usage: CallUsage | null = null;
  const costs: (CallCost | null)[] = [];
  let calls = 0;

  for (const s of steps) {
    const m = metered(s.providerMetadata);
    if (!m) continue;
    calls++;
    usage = addCallUsage(usage, m.usage);
    costs.push(m.cost);
  }

  return {usage, cost: addCosts(costs), calls};
}

function withMetered(
  providerMetadata: SharedV4ProviderMetadata | undefined,
  m: Metered,
): SharedV4ProviderMetadata {
  return {...providerMetadata, [KEY]: m as unknown as JSONObject};
}

const isAbort = (err: unknown, signal?: AbortSignal) =>
  signal?.aborted ||
  (err instanceof Error &&
    (err.name === 'AbortError' || err.name === 'TimeoutError'));

/** Records one call with the meter, priced at the model's rates now. Returns what it used and cost. */
function record(
  config: ModelConfig,
  tags: UsageTags,
  status: UsageRecord['status'],
  reported: LanguageModelV4Usage | null,
): Metered {
  const usage = reported ? callUsage(reported) : null;
  const sink = meter;
  if (!sink) return {usage, cost: null};
  let price: ModelPrice | null = null;

  try {
    price = sink.priceOf(config);
  } catch {}

  const cost = usage ? priceCall(usage, price) : null;

  try {
    sink.record({
      v: 1,
      at: Date.now(),
      feature: tags.feature ?? 'other',
      ...(tags.threadId ? {threadId: tags.threadId} : {}),
      ...(tags.projectId ? {projectId: tags.projectId} : {}),
      ...(tags.agentId ? {agentId: tags.agentId} : {}),
      ...(tags.botId ? {botId: tags.botId} : {}),
      modelId: config.id,
      modelName: config.name,
      providerId: config.providerId,
      apiModel: config.modelId,
      status,
      usage,
      price,
      cost,
    });
  } catch (err) {
    console.warn(`Couldn't record a model call: ${(err as Error).message}`);
  }

  return {usage, cost};
}

/**
 * Records every call to the model it wraps, once, when it ends: with its usage, priced at the model's rates then,
 * tagged with `defaults` and then the scope it was started in (see `withUsage`). Calls stopped or failed before the provider reported usage
 * are recorded too, without it. The usage and cost are also left on the call's provider metadata (see `metered`).
 */
export function meteringMiddleware(
  config: ModelConfig,
  defaults: UsageTags = {},
): LanguageModelV4Middleware {
  // A model built for a thread is that thread's whatever scope calls it; the scope says what the call is for.
  const usageTags = (): UsageTags => {
    const s = scope.getStore();

    return {
      ...defaults,
      ...s,
      threadId: defaults.threadId ?? s?.threadId,
      projectId: defaults.projectId ?? s?.projectId,
    };
  };

  return {
    specificationVersion: 'v4',

    wrapGenerate: async ({doGenerate, params}) => {
      const tags = usageTags();

      try {
        const result = await doGenerate();
        const m = record(config, tags, 'ok', result.usage);

        return {
          ...result,
          providerMetadata: withMetered(result.providerMetadata, m),
        };
      } catch (err) {
        record(
          config,
          tags,
          isAbort(err, params.abortSignal) ? 'aborted' : 'error',
          null,
        );

        throw err;
      }
    },

    wrapStream: async ({doStream, params}) => {
      const tags = usageTags();
      const signal = params.abortSignal;
      let settled = false;
      let failed = false;

      const settle = (
        status: UsageRecord['status'],
        usage: LanguageModelV4Usage | null,
      ): Metered | undefined => {
        if (settled) return undefined;
        settled = true;
        signal?.removeEventListener('abort', onAbort);

        return record(config, tags, status, usage);
      };

      // A stopped call may never be read again, so it's recorded when it's stopped rather than when its stream ends.
      const onAbort = () => settle('aborted', null);
      signal?.addEventListener('abort', onAbort, {once: true});
      let result: Awaited<ReturnType<typeof doStream>>;

      try {
        result = await doStream();
      } catch (err) {
        settle(isAbort(err, signal) ? 'aborted' : 'error', null);
        throw err;
      }

      const reader = result.stream.getReader();

      const stream = new ReadableStream<LanguageModelV4StreamPart>({
        async pull(controller) {
          try {
            const {done, value} = await reader.read();

            if (done) {
              // Ended without the provider reporting usage.
              settle(signal?.aborted && !failed ? 'aborted' : 'error', null);
              controller.close();

              return;
            }

            if (value.type === 'finish') {
              const m = settle('ok', value.usage);
              controller.enqueue(
                m
                  ? {
                      ...value,
                      providerMetadata: withMetered(value.providerMetadata, m),
                    }
                  : value,
              );

              return;
            }

            if (value.type === 'error') failed = true;
            controller.enqueue(value);
          } catch (err) {
            settle(isAbort(err, signal) ? 'aborted' : 'error', null);
            controller.error(err);
          }
        },
        cancel(reason) {
          settle('aborted', null);

          return reader.cancel(reason);
        },
      });

      return {...result, stream};
    },
  };
}
