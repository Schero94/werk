import {join} from 'node:path';

import {app} from 'electron';

import type {UsageReport} from '../../shared/types';
import type {AppContext} from '../app-context';
import {UsageCache} from '../usage';
import type {Handlers} from './register';

export function usageHandlers(ctx: AppContext): Pick<Handlers, 'getUsage'> {
  const cache = new UsageCache(
    join(app.getPath('userData'), 'usage-cache.json'),
  );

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

      cache.keep(new Set(store.threads.map(t => t.id)));
      cache.flush();

      return report;
    },
  };
}
