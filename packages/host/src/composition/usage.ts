import {
  type Catalog,
  type ModelConfig,
  priceCall,
  setUsageMeter,
} from '@n8n-loop/core';
import type {ModelPrice, UsageRecord} from '@n8n-loop/protocol';

import type {AppContext} from '../app-context';
import type {Bots} from '../bots/bots';
import type {HostEvents} from '../events';
import type {Dreamer} from '../memory/dreaming';
import type {SettingsStore} from '../stores/settings-store';
import type {WorkspaceStore} from '../stores/workspace-store';
import type {ThreadRegistry} from '../threads/thread-registry';
import {threadUsage} from '../usage';
import {
  type BotOf,
  importedRecord,
  type PricedModel,
  UsageLedger,
} from '../usage-ledger';

/** A model's rates now, from the models.dev catalog; null for custom models and ones it doesn't list. */
export function catalogPrice(
  catalog: Catalog,
  config: Pick<ModelConfig, 'source' | 'providerId' | 'modelId'>,
): ModelPrice | null {
  if (config.source === 'custom') return null;

  return (
    catalog[config.providerId]?.models.find(m => m.id === config.modelId)
      ?.cost ?? null
  );
}

/**
 * The usage ledger, recording every model call the app makes from now on, and pushing a thread's spend to clients as
 * its calls end.
 */
export function composeUsage(
  ctx: Pick<
    AppContext,
    'env' | 'settings' | 'store' | 'catalog' | 'storage'
  > & {
    events: HostEvents;
  },
  later: () => {
    threads: ThreadRegistry;
    dreamer: Dreamer;
    /** Made after the ledger, so absent for calls made before then. */
    bots: Bots | undefined;
  },
): UsageLedger {
  const ledger = new UsageLedger(
    ctx.env.dataDir,
    () => {
      const {threads, dreamer} = later();

      return legacyRecords(
        ctx.settings,
        ctx.store,
        ctx.catalog,
        id => threads.peekEvents(id),
        dreamer,
      );
    },
    () => botOwner(later().bots?.all() ?? [], id => ctx.store.thread(id)),
    ctx.storage,
  );

  // Read the catalog when each call ends, as it's refreshed from models.dev after launch.
  setUsageMeter(ledger.meter(config => catalogPrice(ctx.catalog, config)));
  ledger.onSpend(spend => ctx.events.push('threadSpendChanged', spend));

  return ledger;
}

/**
 * Which bot a call is for: one in a bot's place (its conversation), or in a thread a bot started for itself. A thread the
 * user has taken over is theirs from then on; calls it made before keep the bot they were stamped with.
 */
export function botOwner(
  bots: readonly {id: string; projectId: string; threadId: string}[],
  thread: (id: string) => {privateTo?: string} | undefined,
): BotOf {
  const byProject = new Map(bots.map(b => [b.projectId, b.id]));
  const byThread = new Map(bots.map(b => [b.threadId, b.id]));

  return ({threadId, projectId}) =>
    (projectId && byProject.get(projectId)) ||
    (threadId && (byThread.get(threadId) ?? thread(threadId)?.privateTo)) ||
    undefined;
}

/**
 * What threads' logs and dreaming's state recorded of model calls from before the ledger, as ledger lines: a line per
 * thread, day and model, priced at the rates of the thread's model now (memory's, at its own model's).
 */
export function legacyRecords(
  settings: SettingsStore,
  store: WorkspaceStore,
  catalog: Catalog,
  events: (threadId: string) => Parameters<typeof threadUsage>[1],
  dreamer?: Pick<Dreamer, 'legacyUsage'>,
): UsageRecord[] {
  store.refresh();
  const records: UsageRecord[] = [];

  const byId = (id: string | undefined): PricedModel => {
    const added = id ? settings.model(id) : undefined;
    // An id that isn't added any more still names its catalog model, e.g. "anthropic/claude-haiku-4-5".
    const slash = id?.indexOf('/') ?? -1;
    const providerId =
      added?.providerId ?? (slash > 0 ? id!.slice(0, slash) : 'unknown');

    const apiModel =
      added?.modelId ?? (slash > 0 ? id!.slice(slash + 1) : (id ?? 'unknown'));

    const listed = catalog[providerId]?.models.find(m => m.id === apiModel);

    return {
      modelId: added?.id ?? id ?? 'unknown',
      modelName: added?.name ?? listed?.name ?? id ?? 'Unknown model',
      providerId,
      apiModel,
      price: added?.source === 'custom' ? null : (listed?.cost ?? null),
    };
  };

  for (const meta of store.threads) {
    let logged;

    try {
      logged = threadUsage(meta, events(meta.id));
    } catch (err) {
      console.warn(
        `Couldn't read thread ${meta.id}'s usage: ${(err as Error).message}`,
      );

      continue;
    }

    const own = settings.modelFor(meta.modelId);

    for (const u of logged) {
      const model = u.memory && u.model ? byId(u.model) : byId(own?.id);
      records.push(
        importedRecord(
          {
            at: u.at,
            feature: u.memory ? 'memory.observer' : 'agent',
            threadId: u.threadId,
            projectId: u.projectId,
          },
          model,
          u.usage,
          u.calls,
          priceCall,
        ),
      );
    }
  }

  for (const d of dreamer?.legacyUsage() ?? []) {
    const [y, m, day] = d.day.split('-').map(Number);
    records.push(
      importedRecord(
        {
          at: new Date(y!, m! - 1, day!, 12).getTime(),
          feature: 'memory.dream',
        },
        byId(d.model),
        d.usage,
        d.calls,
        priceCall,
      ),
    );
  }

  return records;
}
