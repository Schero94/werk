import {join} from 'node:path';

import type {UsageReport} from '@n8n-loop/protocol/host-api/types';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';
import {UsageCache} from '../usage';

export function usageHandlers(ctx: AppContext): Pick<Handlers, 'getUsage'> {
  const cache = new UsageCache(join(ctx.env.dataDir, 'usage-cache.json'));

  return {
    getUsage() {
      const {store, threads} = ctx;
      store.refresh();
      const report: UsageReport = {entries: [], pricing: {}, modelPricing: {}};

      for (const meta of store.threads) {
        const running = threads.runningEvents(meta.id);
        const entries = running
          ? cache.entries(meta, 0, () => running)
          : cache.entries(
              meta,
              store.threadVersion(meta.id),
              () => store.loadThread(meta.id).events,
            );

        if (entries.length === 0) continue;
        report.entries.push(...entries);
        report.pricing[meta.id] = ctx.pricing(meta.id);

        for (const e of entries) {
          if (e.model && !(e.model in report.modelPricing))
            report.modelPricing[e.model] = ctx.modelPricing(e.model);
        }
      }

      // Dreaming isn't any thread's, so it comes from the dreamer; it always runs on the memory model.
      const dreams = ctx.dreamer.usage();

      if (dreams.length) {
        report.entries.push(...dreams);
        report.pricing[dreams[0]!.threadId] = null;

        for (const e of dreams) {
          if (e.model && !(e.model in report.modelPricing))
            report.modelPricing[e.model] = ctx.modelPricing(e.model);
        }
      }

      cache.keep(new Set(store.threads.map(t => t.id)));
      cache.flush();

      return report;
    },
  };
}
