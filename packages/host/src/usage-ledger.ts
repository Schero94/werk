import {mkdirSync, readdirSync} from 'node:fs';
import {join} from 'node:path';

import {addCosts, type UsageMeter} from '@n8n-loop/core';
import type {CallCost, ModelPrice, UsageRecord} from '@n8n-loop/protocol';
import type {ThreadSpend, UsageEntry} from '@n8n-loop/protocol/host-api/types';

import {
  appendLineDurable,
  appendLinesDurable,
  readLines,
  writeFileAtomic,
} from './stores/durable-file';
import {readJsonFile} from './stores/json-file';
import {addUsage, dayKey, emptyUsage} from './usage';

/** Work no thread owns: it's shown on its own, not under whichever project's model it happened to run on. */
const UNOWNED = new Set<UsageRecord['feature']>(['memory.dream', 'skills']);

/** The bot a call is for, from whose thread and project it was: absent when it's no bot's. */
export type BotOf = (
  call: Pick<UsageRecord, 'threadId' | 'projectId'>,
) => string | undefined;

/** Bump to import threads' logs again, e.g. after fixing how they're read. */
const IMPORT_VERSION = 1;

/**
 * Every model call the app makes, one line each in `usage/YYYY-MM.jsonl`, written once when the call ends with the
 * price it was charged at. The usage page and each thread's spend are read from here alone, so they agree, and nothing
 * a thread does later (switching model, being forked or deleted) changes what was spent.
 *
 * It's read in full once, on first use, and kept summed by day, thread, feature and model; a month's file holds about
 * one line per model call.
 */
export class UsageLedger {
  private readonly dir: string;
  private loaded = false;
  private readonly entries = new Map<string, UsageEntry>();
  private readonly spends = new Map<string, ThreadSpend>();
  private readonly listeners = new Set<(spend: ThreadSpend) => void>();

  constructor(
    dataDir: string,
    /** Calls from before the ledger, to import on first use; see `importLegacy`. */
    private readonly legacy?: () => UsageRecord[],
    /**
     * Which bot a call is for, as things stand now: asked once per recorded call, and once per load for lines written
     * before calls were stamped with their bot.
     */
    private readonly bots?: () => BotOf,
  ) {
    this.dir = join(dataDir, 'usage');
    mkdirSync(this.dir, {recursive: true});
  }

  /** Called with a thread's spend whenever a call of its is recorded. */
  onSpend(listener: (spend: ThreadSpend) => void): () => void {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  }

  /** Adds a call to the ledger. Never throws: a call that can't be recorded is logged and left out. */
  record(record: UsageRecord): void {
    try {
      // Loaded first, so the import of threads' logs from before the ledger can't also count this call.
      this.load();
      const r = this.withBot(normalized(record), this.bots?.());
      appendLineDurable(this.fileFor(r.at), JSON.stringify(r));
      this.add(r);
      if (r.threadId) this.emit(r.threadId);
    } catch (err) {
      console.warn(`Couldn't record a model call: ${(err as Error).message}`);
    }
  }

  /** Every call so far, summed by day, thread, feature and model. */
  report(): UsageEntry[] {
    this.load();

    return [...this.entries.values()];
  }

  /** What a thread's own calls cost so far; null when it made none. */
  spend(threadId: string): ThreadSpend | null {
    this.load();

    return this.spends.get(threadId) ?? null;
  }

  /** A meter that prices calls with `priceOf` and records them here. */
  meter(priceOf: UsageMeter['priceOf']): UsageMeter {
    return {priceOf, record: r => this.record(r)};
  }

  private fileFor(at: number): string {
    return join(this.dir, `${dayKey(at).slice(0, 7)}.jsonl`);
  }

  private load(): void {
    if (this.loaded) return;
    this.importLegacy();
    const botOf = this.bots?.();

    for (const name of readdirSync(this.dir).sort()) {
      if (!/^\d{4}-\d{2}\.jsonl$/.test(name)) continue;
      for (const r of readLines<UsageRecord>(join(this.dir, name)))
        if (r && r.v === 1) this.add(this.withBot(r, botOf));
    }

    this.loaded = true;
  }

  /**
   * Once, the calls threads' logs and dreaming's state knew of from before the ledger: summed per day, priced at the
   * rates their thread's model has now, and marked approximate. Calls made since are recorded as they end.
   */
  private importLegacy(): void {
    const marker = join(this.dir, 'imported.json');
    const done = readJsonFile<{version?: number} | null>(marker, null);
    if (done?.version !== undefined && done.version >= IMPORT_VERSION) return;

    if (done?.version === undefined && this.legacy) {
      let records: UsageRecord[] = [];

      try {
        records = this.legacy();
      } catch (err) {
        console.warn(
          `Couldn't import usage from before the ledger: ${(err as Error).message}`,
        );
      }

      // Written a month's file at a time: one flush each, rather than one per record.
      const byFile = new Map<string, string[]>();

      for (const r of records) {
        const file = this.fileFor(r.at);
        const lines = byFile.get(file) ?? [];
        lines.push(JSON.stringify(normalized({...r, approximate: true})));
        byFile.set(file, lines);
      }

      for (const [file, lines] of byFile) appendLinesDurable(file, lines);
    }

    writeFileAtomic(
      marker,
      JSON.stringify({version: IMPORT_VERSION, at: Date.now()}),
    );
  }

  /** The call with the bot it was for, when it doesn't say and one is found. Never throws. */
  private withBot(r: UsageRecord, botOf: BotOf | undefined): UsageRecord {
    if (r.botId || !botOf || (!r.threadId && !r.projectId)) return r;
    let botId: string | undefined;

    try {
      botId = botOf(r);
    } catch {}

    return botId ? {...r, botId} : r;
  }

  private add(r: UsageRecord): void {
    const day = dayKey(r.at);
    const approximate = r.approximate ?? false;
    const key = [
      day,
      r.threadId ?? '',
      r.projectId ?? '',
      r.botId ?? '',
      r.feature,
      r.modelId,
      approximate ? 'a' : '',
    ].join('\u0000');

    const calls = r.calls ?? 1;
    let e = this.entries.get(key);

    if (!e) {
      e = {
        day,
        ...(r.threadId ? {threadId: r.threadId} : {}),
        ...(r.projectId ? {projectId: r.projectId} : {}),
        ...(r.botId ? {botId: r.botId} : {}),
        feature: r.feature,
        modelId: r.modelId,
        modelName: r.modelName,
        usage: emptyUsage(),
        cost: null,
        calls: 0,
        unreported: 0,
        approximate,
      };

      this.entries.set(key, e);
    }

    e.calls += calls;
    if (!r.usage) e.unreported += calls;
    else
      addUsage(e.usage, {
        inputTokens: r.usage.input,
        outputTokens: r.usage.output,
        cacheReadTokens: r.usage.cacheRead,
        cacheWriteTokens: r.usage.cacheWrite,
        ...(r.usage.reasoning ? {reasoningTokens: r.usage.reasoning} : {}),
      });

    e.cost = addCosts([e.cost, r.cost]);

    if (r.threadId) {
      const s = this.spends.get(r.threadId) ?? {
        threadId: r.threadId,
        cost: 0,
        calls: 0,
        unpriced: 0,
        estimated: false,
        approximate: false,
      };

      s.calls += calls;
      if (r.cost) s.cost += r.cost.total;
      else if (r.usage) s.unpriced += calls;
      s.estimated ||= r.cost?.estimated ?? false;
      s.approximate ||= approximate;
      this.spends.set(r.threadId, s);
    }
  }

  private emit(threadId: string): void {
    const s = this.spends.get(threadId);
    if (!s) return;

    for (const l of this.listeners) {
      try {
        l({...s});
      } catch {}
    }
  }
}

/** A record as the ledger keeps it: work no thread owns isn't any project's either. */
function normalized(r: UsageRecord): UsageRecord {
  if (r.threadId || !UNOWNED.has(r.feature) || !r.projectId) return r;
  const {projectId: _, ...rest} = r;

  return rest;
}

/** The model a past call is priced as, when importing: its settings id, names, and rates now. */
export interface PricedModel {
  modelId: string;
  modelName: string;
  providerId: string;
  apiModel: string;
  price: ModelPrice | null;
}

function baseRates({tiers: _, ...base}: ModelPrice): ModelPrice {
  return base;
}

/** A ledger line for calls summed from an old log, priced at `model`'s rates now. */
export function importedRecord(
  base: Pick<UsageRecord, 'at' | 'feature' | 'threadId' | 'projectId'>,
  model: PricedModel,
  usage: {
    inputTokens: number;
    outputTokens: number;
    cacheReadTokens: number;
    cacheWriteTokens: number;
    reasoningTokens?: number;
  },
  calls: number,
  price: (
    u: NonNullable<UsageRecord['usage']>,
    p: ModelPrice | null,
  ) => CallCost | null,
): UsageRecord {
  const callUsage = {
    input: usage.inputTokens,
    noCache: Math.max(
      usage.inputTokens - usage.cacheReadTokens - usage.cacheWriteTokens,
      0,
    ),
    cacheRead: usage.cacheReadTokens,
    cacheWrite: usage.cacheWriteTokens,
    output: usage.outputTokens,
    ...(usage.reasoningTokens ? {reasoning: usage.reasoningTokens} : {}),
  };

  return {
    v: 1,
    ...base,
    modelId: model.modelId,
    modelName: model.modelName,
    providerId: model.providerId,
    apiModel: model.apiModel,
    status: 'ok',
    usage: callUsage,
    price: model.price,
    // Summed calls are priced together, so a long-context tier can't be told apart: the base rates are used.
    cost: price(callUsage, model.price && baseRates(model.price)),
    calls,
    approximate: true,
  };
}
