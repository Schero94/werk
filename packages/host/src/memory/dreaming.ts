import {mkdirSync} from 'node:fs';
import {join} from 'node:path';

import {
  dream,
  type LearnedSkills,
  type MemoryModel,
  skillPass,
} from '@n8n-loop/core';
import {
  type MemoryEntry,
  type MemoryScope,
  type MemoryStore,
  memoryScopeKey,
} from '@n8n-loop/protocol';
import type {UsageEntry} from '@n8n-loop/protocol/host-api/types';

import type {HostEnv} from '../env';
import {writeFileAtomic} from '../stores/durable-file';
import {readJsonFile} from '../stores/json-file';
import {dayKey} from '../usage';

/** Dreaming's model calls show on the usage page under this pseudo-thread. */
export const DREAM_THREAD_ID = 'memory-dreaming';
/** Days of dreaming usage kept. */
const KEEP_USAGE_DAYS = 400;

/** How often memory is tidied, and how often the host checks whether it's time. */
const EVERY_MS = 24 * 60 * 60_000;
const CHECK_MS = 60 * 60_000;
/** A run that hasn't finished by then is taken to have died, and another copy may start one. */
const LEASE_MS = 30 * 60_000;
/** Entries checked against their source per scope when the user asks for a tidy-up; a nightly run checks fewer. */
const TIDY_CHECKS = 20;

/**
 * Whether the copy of the app that took a lease is still running. A copy that quit or crashed mid-run would otherwise
 * hold dreaming, and the user's own "clean up", for up to `LEASE_MS`.
 */
export function ownerAlive(owner: string): boolean {
  const pid = Number(owner.split('-')[0]);
  if (!Number.isInteger(pid) || pid <= 0) return true;

  try {
    process.kill(pid, 0);

    return true;
  } catch (error) {
    // EPERM: it runs, as another user. Only "no such process" frees the lease.
    return (error as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}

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
  /** The code each entry names that the scope's folders no longer have, by entry id. */
  gone?(
    scope: MemoryScope,
    entries: readonly MemoryEntry[],
  ): Promise<Record<string, string[]>>;
  /**
   * The learned skills kept for a scope, with the other skills its project sees, when it's a project's with memory
   * on; their pass runs after memory's.
   */
  skills?(scope: MemoryScope): Promise<
    | {
        store: LearnedSkills;
        others: {name: string; description: string}[];
      }
    | undefined
  >;
}

/** What a run changed. */
export interface DreamReport {
  /** Changes waiting for the user. */
  proposed: number;
  /** Changes made directly. */
  applied: number;
  /** Entries checked against the thread or file they came from. */
  checked: number;
}

/**
 * Runs dreaming once a day in the background, on the memory model. Copies of the app share one state file and take
 * a lease on it, so only one dreams at a time. A server would call `runOnce` from a cron instead.
 */
export class Dreamer {
  private readonly file: string;
  /** `<pid>-<start>`: the pid lets a later copy see that the lease's holder has exited. */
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
    return readJsonFile<DreamState>(this.file, () => ({}));
  }

  /** Dreaming's model calls, a usage entry per day and model. */
  usage(): UsageEntry[] {
    // Saved before entries said what they were for.
    return (this.read().usage ?? []).map(u => ({...u, source: 'dreaming'}));
  }

  private async tick(now = Date.now()): Promise<void> {
    const state = this.read();
    if (state.lastRun && now - state.lastRun < EVERY_MS) return;
    await this.runOnce(now);
  }

  /** Dreams over every scope now, unless another copy holds the lease. Returns how many changes it made or proposed. */
  async runOnce(now = Date.now()): Promise<number> {
    const report = await this.run(now);

    return report.proposed + report.applied;
  }

  /**
   * Tidies some scopes now, because the user asked: the same pass as the daily one, checking more entries against
   * their source. The daily run still happens when it's due.
   */
  tidy(scopes: readonly MemoryScope[], now = Date.now()): Promise<DreamReport> {
    return this.run(now, scopes);
  }

  private async run(
    now: number,
    only?: readonly MemoryScope[],
  ): Promise<DreamReport> {
    const none = {proposed: 0, applied: 0, checked: 0};
    if (this.running) return none;
    const state = this.read();
    if (
      state.lease &&
      state.lease.owner !== this.owner &&
      state.lease.until > now &&
      ownerAlive(state.lease.owner)
    )
      return none;
    const model = this.deps.model();
    if (!model) return none;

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

      for (const scope of only ?? (await this.deps.scopes())) {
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
            ...(this.deps.gone && {gone: this.deps.gone}),
            // Asked for by the user: worth looking at more of the backlog than a nightly run does.
            ...(only && {maxChecks: TIDY_CHECKS}),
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

        // After memory's pass, so a skill made from entries sees them tidied.
        try {
          const skills = await this.deps.skills?.(scope);

          if (skills) {
            const result = await skillPass({
              store: skills.store,
              model,
              runId,
              memory: {store: this.deps.memory, scope},
              others: skills.others,
              now,
            });

            applied += result.applied;
            calls += result.calls;
            inputTokens += result.usage.inputTokens;
            outputTokens += result.usage.outputTokens;
            for (const line of result.log)
              console.info(`[skills] ${key}: ${line}`);
          }
        } catch (err) {
          console.warn(`[skills] the skill pass over ${key} failed:`, err);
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
            source: 'dreaming',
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
          // A tidy-up of a few scopes doesn't stand in for the daily run over all of them.
          ...(only
            ? state.lastRun !== undefined && {lastRun: state.lastRun}
            : {lastRun: now}),
          usage: usage.filter(u => u.day >= oldest),
        }),
      );
    }

    if (proposed || applied || checked)
      console.info(
        `[memory] dreaming checked ${checked} entries, made ${applied} changes, proposed ${proposed}`,
      );

    return {proposed, applied, checked};
  }
}
