import {join} from 'node:path';

import type {CoreEvent} from '@n8n-loop/protocol';
import type {UsageEntry, UsageReport} from '@n8n-loop/protocol/host-api/types';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import type {ThreadMeta} from '../stores/workspace-store';
import {threadUsage, UsageCache} from '../usage';

/**
 * How long the usage cache waits before it's written to its file. A report comes after every turn that starts or ends,
 * and the cache only spares the next launch from rereading threads, so it needn't be flushed to disk each time.
 */
const CACHE_WRITE_MS = 5000;

export function usageHandlers(
  ctx: Pick<
    AppContext,
    | 'env'
    | 'store'
    | 'threads'
    | 'dreamer'
    | 'usageLog'
    | 'pricing'
    | 'modelPricing'
  >,
): Pick<Handlers, 'getUsage'> {
  const cache = new UsageCache(join(ctx.env.dataDir, 'usage-cache.json'));
  let writeTimer: NodeJS.Timeout | null = null;
  /**
   * Running threads' usage, until they have more events: a report comes after every turn that starts or ends, and
   * rescanning each running thread's whole log every time adds up with several at work.
   */
  const running = new Map<
    string,
    {
      events: readonly CoreEvent[];
      length: number;
      key: string;
      /** The last event that changes usage, by identity: a turn withdrawn and another started can share its index. */
      mark: CoreEvent | undefined;
      entries: UsageEntry[];
    }
  >();

  return {
    getUsage() {
      const {store, threads} = ctx;
      store.refresh();
      const report: UsageReport = {entries: [], pricing: {}, modelPricing: {}};

      for (const meta of store.threads) {
        const live = threads.runningEvents(meta.id);
        const entries = live
          ? runningEntries(meta, live)
          : // A thread held here is read from memory when it's what's saved: one that just finished a turn isn't
            // parsed from its file again. Only reads; opening a thread is what recovers an interrupted turn.
            cache.entries(meta, store.threadVersion(meta.id), () =>
              threads.peekEvents(meta.id),
            );

        report.entries.push(...entries);
      }

      // Calls outside threads' logs: titles, review guides, suggestions, deleted reviewers. Dreaming isn't any thread's,
      // so it comes from the dreamer; it always runs on the memory model.
      report.entries.push(...ctx.usageLog.entries(), ...ctx.dreamer.usage());

      // Each thread's prices, for calls on its own model; a reviewer's are counted under the thread it reviewed, and
      // dreaming's pseudo-thread has none.
      for (const e of report.entries) {
        if (!(e.threadId in report.pricing))
          report.pricing[e.threadId] = ctx.store.thread(e.threadId)
            ? ctx.pricing(e.threadId)
            : null;

        if (e.model && !(e.model in report.modelPricing))
          report.modelPricing[e.model] = ctx.modelPricing(e.model);
      }

      const ids = new Set(store.threads.map(t => t.id));
      cache.keep(ids);

      for (const id of running.keys())
        if (!ids.has(id) || !threads.runningEvents(id)) running.delete(id);

      writeTimer ??= setTimeout(() => {
        writeTimer = null;
        cache.flush();
      }, CACHE_WRITE_MS);

      writeTimer.unref?.();

      return report;
    },
  };

  function runningEntries(
    meta: ThreadMeta,
    events: readonly CoreEvent[],
  ): UsageEntry[] {
    // A running turn only adds events, and only model calls and turn starts change its usage: where the last of those
    // is tells whether it can have changed, however much text streamed since. Searching from the end stops there.
    const last = events.findLastIndex(
      e =>
        e.type === 'turn.started' ||
        e.type === 'context.updated' ||
        e.type === 'agent.step' ||
        e.type === 'memory.updated',
    );

    const key = `${last}:${meta.projectId}:${meta.createdAt}:${meta.updatedAt}:${meta.inheritedTurns ?? 0}:${meta.modelId ?? ''}`;
    const mark = events[last];
    const hit = running.get(meta.id);

    // A withdrawn turn shortens the log, which then can't be trusted to match.
    if (
      hit &&
      hit.events === events &&
      hit.length <= events.length &&
      hit.key === key &&
      hit.mark === mark
    ) {
      hit.length = events.length;

      return hit.entries;
    }

    const entries = threadUsage(meta, events);
    running.set(meta.id, {
      events,
      length: events.length,
      key,
      mark,
      entries,
    });

    return entries;
  }
}
