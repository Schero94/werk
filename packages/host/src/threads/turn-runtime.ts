import type {
  ApprovalPolicy,
  CoreEvent,
  NetworkAccess,
  TurnRuntime,
} from '@n8n-loop/protocol';

import type {Runtime} from '../runtime';
import type {SettingsStore} from '../stores/settings-store';

/** How a turn on `runtime` runs with the current settings: what `turn.started` records (see `TurnRuntime`). */
export function turnRuntime(
  settings: SettingsStore,
  runtime: Pick<Runtime, 'modelId' | 'contextWindow' | 'placement'> &
    Partial<Pick<Runtime, 'effort'>>,
  /** The thread's own settings, when it has them (a bot's conversation). */
  own: {policy?: ApprovalPolicy; network?: NetworkAccess} = {},
): TurnRuntime {
  const model = settings.model(runtime.modelId);

  return {
    model: {
      id: runtime.modelId,
      name: model?.name ?? runtime.modelId,
      providerName: model?.providerName ?? '',
    },
    effort:
      runtime.effort !== undefined ? runtime.effort : (model?.effort ?? null),
    ...(runtime.contextWindow ? {contextWindow: runtime.contextWindow} : {}),
    policy: own.policy ?? settings.policy,
    network: own.network ?? settings.network,
    placement: runtime.placement,
    subagentModel: settings.subagentModel?.id ?? null,
    observerModel: settings.observerModel?.id ?? null,
    smallModel: settings.smallModel?.id ?? null,
    memoryWatch: settings.memoryWatch,
    messageWhileRunning: settings.messageWhileRunning,
  };
}

/** The stamp the thread's latest turns ran with: the last one recorded, or undefined if none was. */
export function lastTurnRuntime(
  events: readonly CoreEvent[],
): TurnRuntime | undefined {
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i]!;
    if (e.type === 'turn.started' && e.runtime) return e.runtime;
  }

  return undefined;
}

/** `now`, unless the thread's last stamp already says the same: then nothing needs recording. */
export function changedTurnRuntime(
  now: TurnRuntime,
  events: readonly CoreEvent[],
): TurnRuntime | undefined {
  const last = lastTurnRuntime(events);

  return last && sameRuntime(last, now) ? undefined : now;
}

function sameRuntime(a: TurnRuntime, b: TurnRuntime): boolean {
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}

/** Key order doesn't matter: stamps read back from disk may list fields in another order. */
function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map(k => [k, sorted((value as Record<string, unknown>)[k])]),
  );
}
