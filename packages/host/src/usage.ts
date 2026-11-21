import type {CoreEvent, StepUsage} from '@n8n-loop/protocol';
import type {UsageEntry, UsageSource} from '@n8n-loop/protocol/host-api/types';

import {writeFileAtomic} from './stores/durable-file';
import {readJsonFile} from './stores/json-file';
import type {ThreadMeta} from './stores/workspace-store';

/** A local calendar day as YYYY-MM-DD. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * A thread's model calls summed per day, each dated by the turn it belongs to.
 * Turns from before start times were recorded take the last known time, starting from the thread's creation;
 * the thread's last turn is the one its `updatedAt` marks.
 * A fork's copied turns are left out, as the thread they came from already counts them.
 * A reviewer thread's calls are the review's of the thread it reviewed, and are counted there.
 */
export function threadUsage(
  meta: Pick<
    ThreadMeta,
    | 'id'
    | 'projectId'
    | 'createdAt'
    | 'updatedAt'
    | 'inheritedTurns'
    | 'reviewOf'
    | 'modelId'
  >,
  events: readonly CoreEvent[],
): UsageEntry[] {
  const lastStart = events.findLastIndex(e => e.type === 'turn.started');
  const byDay = new Map<string, UsageEntry>();
  let when = meta.createdAt;
  let approximate = false;
  let turn = -1;
  events.forEach((e, i) => {
    if (e.type === 'turn.started') {
      turn++;
      approximate = e.at === undefined;
      when = e.at ?? (i === lastStart ? meta.updatedAt : when);

      return;
    }

    // Subagents' model calls are the thread's too, and so are observational memory's.
    if (
      (e.type !== 'context.updated' &&
        e.type !== 'agent.step' &&
        e.type !== 'memory.updated') ||
      !e.step
    )
      return;
    if (turn < (meta.inheritedTurns ?? 0)) return;
    const day = dayKey(when);
    const source: UsageSource = meta.reviewOf
      ? 'review'
      : e.type === 'memory.updated'
        ? 'observer'
        : e.type === 'agent.step'
          ? 'subagent'
          : 'agent';

    // Subagents name their model since it was recorded; a reviewer's own turns are priced at its model, which can
    // differ from the reviewed thread's.
    const model =
      (e.type === 'context.updated' ? undefined : e.model) ??
      (meta.reviewOf && e.type === 'context.updated'
        ? meta.modelId
        : undefined);

    const key = `${day} ${source} ${model ?? ''}`;
    let entry = byDay.get(key);

    if (!entry) {
      entry = {
        day,
        threadId: meta.reviewOf ?? meta.id,
        projectId: meta.projectId,
        usage: emptyUsage(),
        calls: 0,
        source,
        approximate: false,
        ...(model && {model}),
      };

      byDay.set(key, entry);
    }

    addUsage(entry.usage, e.step);
    entry.calls++;
    entry.approximate ||= approximate;
  });

  return [...byDay.values()];
}

export function emptyUsage(): StepUsage {
  return {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
}

export function addUsage(into: StepUsage, u: StepUsage): void {
  into.inputTokens += u.inputTokens;
  into.outputTokens += u.outputTokens;
  into.cacheReadTokens += u.cacheReadTokens;
  into.cacheWriteTokens += u.cacheWriteTokens;
}

/** Bump when `threadUsage` changes what it computes, so cached results from before are recomputed. */
const CACHE_FORMAT = 2;

interface Cached {
  key: string;
  entries: UsageEntry[];
}

/**
 * Remembers each saved thread's usage until its file changes, so reopening the usage page doesn't reread every thread.
 * With a file, it's kept across launches too: otherwise the first report after launch parses every thread in full.
 */
export class UsageCache {
  private readonly saved = new Map<string, Cached>();
  private dirty = false;

  constructor(private readonly file?: string) {
    if (!file) return;
    // A damaged cache is just recomputed.
    const data = readJsonFile<{
      format?: number;
      threads?: Record<string, Cached>;
    } | null>(file, null);

    if (data?.format !== CACHE_FORMAT || !data.threads) return;
    for (const [id, c] of Object.entries(data.threads)) this.saved.set(id, c);
  }

  entries(
    meta: ThreadMeta,
    version: number,
    load: () => readonly CoreEvent[],
  ): UsageEntry[] {
    // The file's version, plus what `threadUsage` reads from the thread's metadata.
    const key = `${version}:${meta.createdAt}:${meta.updatedAt}:${meta.inheritedTurns ?? 0}`;
    const hit = this.saved.get(meta.id);
    if (hit && hit.key === key && version !== 0) return hit.entries;
    const entries = threadUsage(meta, load());

    if (version !== 0) {
      this.saved.set(meta.id, {key, entries});
      this.dirty = true;
    }

    return entries;
  }

  /** Forgets threads that no longer exist. */
  keep(ids: ReadonlySet<string>): void {
    for (const id of this.saved.keys()) {
      if (!ids.has(id)) {
        this.saved.delete(id);
        this.dirty = true;
      }
    }
  }

  /** Writes the cache to its file, if it has one and anything changed. */
  flush(): void {
    if (!this.file || !this.dirty) return;

    try {
      writeFileAtomic(
        this.file,
        JSON.stringify({
          format: CACHE_FORMAT,
          threads: Object.fromEntries(this.saved),
        }),
      );

      this.dirty = false;
    } catch (err) {
      console.error("Couldn't save the usage cache:", err);
    }
  }
}
