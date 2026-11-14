import {existsSync, mkdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';

import {dream, type MemoryModel} from '@n8n-loop/core';
import {
  type MemoryScope,
  type MemoryStore,
  memoryScopeKey,
} from '@n8n-loop/protocol';
import type {UsageEntry} from '@n8n-loop/protocol/host-api/types';

import type {HostEnv} from './env';
import {writeFileAtomic} from './stores/durable-file';
import {dayKey} from './usage';

/** Dreaming's model calls show on the usage page under this pseudo-thread. */
export const DREAM_THREAD_ID = 'memory-dreaming';
/** Days of dreaming usage kept. */
const KEEP_USAGE_DAYS = 400;

/** How often memory is tidied, and how often the host checks whether it's time. */
const EVERY_MS = 24 * 60 * 60_000;
const CHECK_MS = 60 * 60_000;
/** A run that hasn't finished by then is taken to have died, and another copy may start one. */
const LEASE_MS = 30 * 60_000;

interface DreamState {
  lastRun?: number;
  /** Which copy of the app is dreaming, and until when its claim holds. */
  lease?: {owner: string; until: number};
  /** What each day's runs cost, for the usage page. */
  usage?: UsageEntry[];
}

export interface DreamerDeps {
  env: Pick<HostEnv, 'dataDir'>;
  memory: MemoryStore;
  /** Every scope worth tidying: the user's, each project's and each outside system's. */
  scopes(): MemoryScope[] | Promise<MemoryScope[]>;
  /** The model to dream on, or undefined when none can be called yet. */
  model(): MemoryModel | undefined;
  /** A thread's transcript, for checking entries against where they came from; undefined when it's gone. */
  transcript?(threadId: string): Promise<string | undefined>;
  /** A file's current text, for checking code facts; undefined when it can't be found. */
  readSource?(scope: MemoryScope, from: string): Promise<string | undefined>;
  /** Threads worked in since the last run in a scope's projects, newest first. */
  recentThreads?(scope: MemoryScope, since: number): Promise<string[]>;
  /** In how many conversations each entry was seen, by id (memory watch's evidence). */
  seen?(): Record<string, number>;
}

/**
 * Runs dreaming once a day in the background, on the memory model. Copies of the app share one state file and take
 * a lease on it, so only one dreams at a time. A server would call `runOnce` from a cron instead.
 */
export class Dreamer {
  private readonly file: string;
  private readonly owner = `${process.pid}-${Date.now()}`;
  private timer: NodeJS.Timeout | undefined;
  private running = false;

  constructor(private readonly deps: DreamerDeps) {
    const dir = join(deps.env.dataDir, 'memory');
    mkdirSync(dir, {recursive: true});
    this.file = join(dir, 'dreaming.json');
  }

  start(): void {
    // Not right at launch: the app has better things to do while it starts.
    this.timer = setInterval(() => void this.tick(), CHECK_MS);
    this.timer.unref();
    setTimeout(() => void this.tick(), 5 * 60_000).unref();
  }

  stop(): void {
    clearInterval(this.timer);
  }

  private read(): DreamState {
    try {
      return existsSync(this.file)
        ? (JSON.parse(readFileSync(this.file, 'utf8')) as DreamState)
        : {};
    } catch {
      return {};
    }
  }

  /** Dreaming's model calls, a usage entry per day and model. */
  usage(): UsageEntry[] {
    return this.read().usage ?? [];
  }

  private async tick(now = Date.now()): Promise<void> {
    const state = this.read();
    if (state.lastRun && now - state.lastRun < EVERY_MS) return;
    await this.runOnce(now);
  }

  /** Dreams over every scope now, unless another copy holds the lease. Returns how many changes it made or proposed. */
  async runOnce(now = Date.now()): Promise<number> {
    if (this.running) return 0;
    const state = this.read();
    if (
      state.lease &&
      state.lease.owner !== this.owner &&
      state.lease.until > now
    )
      return 0;
    const model = this.deps.model();
    if (!model) return 0;

    this.running = true;
    writeFileAtomic(
      this.file,
      JSON.stringify({
        ...state,
        lease: {owner: this.owner, until: now + LEASE_MS},
      }),
    );

    let proposed = 0;
    let applied = 0;
    let checked = 0;
    const runId = new Date(now).toISOString().slice(0, 10);
    const seen = new Set<string>();
    let inputTokens = 0;
    let outputTokens = 0;
    let calls = 0;

    try {
      const since = state.lastRun ?? now - EVERY_MS;

      for (const scope of await this.deps.scopes()) {
        const key = memoryScopeKey(scope);
        if (seen.has(key)) continue;
        seen.add(key);

        try {
          const result = await dream({
            store: this.deps.memory,
            scope,
            model,
            runId,
            ...(this.deps.transcript && {transcript: this.deps.transcript}),
            ...(this.deps.readSource && {readSource: this.deps.readSource}),
            ...(this.deps.seen && {seen: async () => this.deps.seen!()}),
            ...(this.deps.recentThreads && {
              recentThreads: () => this.deps.recentThreads!(scope, since),
            }),
          });

          proposed += result.proposed;
          applied += result.applied;
          checked += result.checked;
          if (result.usage.inputTokens || result.usage.outputTokens) calls++;
          inputTokens += result.usage.inputTokens;
          outputTokens += result.usage.outputTokens;
        } catch (err) {
          console.warn(`[memory] dreaming over ${key} failed:`, err);
        }
      }
    } finally {
      this.running = false;
      const usage = this.read().usage ?? [];

      if (calls) {
        const day = dayKey(now);
        let entry = usage.find(u => u.day === day && u.model === model.id);

        if (!entry) {
          entry = {
            day,
            threadId: DREAM_THREAD_ID,
            projectId: '',
            usage: {
              inputTokens: 0,
              outputTokens: 0,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
            },
            calls: 0,
            memory: true,
            approximate: false,
            ...(model.id && {model: model.id}),
          };

          usage.push(entry);
        }

        entry.usage.inputTokens += inputTokens;
        entry.usage.outputTokens += outputTokens;
        entry.calls += calls;
      }

      const oldest = dayKey(now - KEEP_USAGE_DAYS * 24 * 60 * 60_000);
      writeFileAtomic(
        this.file,
        JSON.stringify({
          lastRun: now,
          usage: usage.filter(u => u.day >= oldest),
        }),
      );
    }

    if (proposed || applied || checked)
      console.info(
        `[memory] dreaming checked ${checked} entries, made ${applied} changes, proposed ${proposed}`,
      );

    return proposed + applied;
  }
}
