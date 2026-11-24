import type {ModelConfig} from '@n8n-loop/core';

import type {SettingsStore} from '../stores/settings-store';
import type {ThreadMeta} from '../stores/workspace/types';

/** What a thread keeps of its own, so a later change in Settings only reaches threads started after it. */
export type ThreadOwnSettings = Pick<
  ThreadMeta,
  'policy' | 'network' | 'effort' | 'contextLimit'
>;

/**
 * The model's effort and context window as they are now, for a thread that starts on it or switches to it. The window
 * is kept even when it's the model's full one, so a cap set on the model later doesn't lower it.
 */
export function modelOwnSettings(
  model: ModelConfig | undefined,
): Pick<ThreadOwnSettings, 'effort' | 'contextLimit'> {
  if (!model) return {};

  return {
    // Set even when absent, so a thread switching to a model without levels drops the old model's.
    effort: model.effort ?? undefined,
    contextLimit: Math.min(
      model.contextLimit ?? model.contextWindow,
      model.contextWindow,
    ),
  };
}

/**
 * The settings a new thread on `modelId` keeps: those of `from` (the thread it's forked from or started by) where it
 * has its own, else the app's and the model's as they are now.
 */
export function threadOwnSettings(
  settings: SettingsStore,
  modelId: string | undefined,
  from?: ThreadOwnSettings & Pick<ThreadMeta, 'modelId'>,
): ThreadOwnSettings {
  const model = settings.modelFor(modelId);
  // Effort and context window belong to a model: only carried over when the new thread runs on the same one.
  const sameModel = from && model && settings.modelFor(from.modelId) === model;

  return {
    policy: from?.policy ?? settings.policy,
    network: from?.network ?? settings.network,
    ...modelOwnSettings(model),
    ...(sameModel && from.effort && {effort: from.effort}),
    ...(sameModel && from.contextLimit && {contextLimit: from.contextLimit}),
  };
}
