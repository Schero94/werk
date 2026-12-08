import {minimalReasoning, resolveModel, titleModelConfig} from '@n8n-loop/core';

import type {AppContext} from './app-context';

type ResolvedModel = ReturnType<typeof resolveModel>;

/** The model a side task for a thread uses: the subagent model when asked and set, else the thread's own. */
export function threadModel(
  ctx: AppContext,
  threadId: string,
  preferSubagent: boolean,
): ResolvedModel {
  const {store, settings} = ctx;
  const config =
    (preferSubagent
      ? settings.subagentModelFor(store.thread(threadId)?.subagentModelId)
      : undefined) ?? settings.modelFor(store.thread(threadId)?.modelId);

  const connection = config && settings.connection(config.id);
  if (!connection)
    throw new Error('There is no model to use. Add one in Settings.');

  return resolveModel(
    connection.config,
    connection.keys,
    connection.env,
    {},
    {threadId, projectId: store.thread(threadId)?.projectId},
  );
}

/** The model for a quick task (a title, a commit message, a PR draft): the small model the user picked, else the thread provider's own small one; null when there's none. */
export function smallThreadModel(
  ctx: AppContext,
  threadId?: string,
): ResolvedModel | null {
  const {store, settings} = ctx;
  const thread = threadId ? store.thread(threadId) : undefined;
  const chosen = settings.smallModel;
  const config = chosen ?? settings.modelFor(thread?.modelId);

  const connection = config && settings.connection(config.id);
  if (!connection) return null;
  const small = chosen
    ? minimalReasoning(connection.config)
    : titleModelConfig(ctx.catalog, connection.config);

  return resolveModel(
    small,
    connection.keys,
    connection.env,
    {},
    {threadId, projectId: thread?.projectId},
  );
}

/** The model that evaluates risky actions in Auto mode: the user's decision model (always at its lowest effort), else the small model. */
export function decisionThreadModel(
  ctx: AppContext,
  threadId?: string,
): ResolvedModel | null {
  const {store, settings} = ctx;
  const chosen = settings.decisionModel;
  if (!chosen) return smallThreadModel(ctx, threadId);

  const thread = threadId ? store.thread(threadId) : undefined;
  const connection = settings.connection(chosen.id);
  if (!connection) return null;

  return resolveModel(
    minimalReasoning(connection.config),
    connection.keys,
    connection.env,
    {},
    {threadId, projectId: thread?.projectId},
  );
}
