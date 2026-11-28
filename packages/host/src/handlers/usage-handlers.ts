import type {UsageReport} from '@n8n-loop/protocol/host-api/types';

import type {AppContext} from '../app-context';
import type {Handlers} from '../dispatcher';

/** The usage page's report: the usage ledger, summed by day, thread, feature and model, as priced when calls ran. */
export function usageHandlers(
  ctx: Pick<AppContext, 'usage'>,
): Pick<Handlers, 'getUsage'> {
  return {
    async getUsage(): Promise<UsageReport> {
      return {entries: await ctx.usage.report()};
    },
  };
}
