import type {
  ModelPricing,
  SessionInfo,
  Workspace,
} from '@n8n-loop/protocol/host-api/types';

import type {AppContext} from '../app-context';
import {CloudSetupError, ProjectError} from '../runtime';

/** Where new threads can run on this host now. */
export function placements(
  ctx: Pick<AppContext, 'cloud' | 'env'>,
): ('local' | 'cloud')[] {
  const cloud = ctx.cloud.available ? (['cloud'] as const) : [];

  return ctx.env.cloudOnly ? [...cloud] : ['local', ...cloud];
}

/** The projects and threads as clients show them, newest thread first. */
export function workspaceView(
  ctx: Pick<AppContext, 'store' | 'threads' | 'env' | 'cloud' | 'gitQueue'>,
): Workspace {
  const {store} = ctx;

  return {
    projects: store.projects.map(p => store.toPublicProject(p)),
    threads: store.threads
      // Agent reviews stay out of every list; one is sent only while it's open, from its thread's Files view.
      .filter(t => !t.reviewOf || t.id === store.activeThreadId)
      .map(t => ({
        ...t,
        status: ctx.threads.status(t.id),
        archivedAt: t.archivedAt ?? null,
        unread: t.unread ?? false,
        interrupted: t.interrupted ?? false,
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt),
    activeProjectId: store.activeProjectId,
    activeThreadId: store.activeThreadId,
    activeWorktreeId: store.draftWorktreeId,
    // A cloud-only host has nowhere else to run threads, whatever was saved.
    activePlacement: ctx.env.cloudOnly ? 'cloud' : store.draftPlacement,
    placements: placements(ctx),
    gitJobs: ctx.gitQueue.list(),
  };
}

/** The open session; `withEvents: false` leaves out the thread's events (see `SessionInfo.eventsOmitted`). */
export function sessionView(
  ctx: Pick<
    AppContext,
    'settings' | 'store' | 'threads' | 'queue' | 'runtime' | 'catalog' | 'usage'
  >,
  withEvents = true,
): SessionInfo {
  const {settings, store} = ctx;
  const projectId = store.activeProjectId;
  const threadId = store.activeThreadId;
  const own = threadId ? store.thread(threadId) : undefined;
  const info: SessionInfo = {
    projectId,
    threadId,
    modelLabel: null,
    modelId: threadId
      ? (settings.modelFor(store.thread(threadId)?.modelId)?.id ?? null)
      : (settings.modelFor(null)?.id ?? null),
    contextWindow: null,
    threadContextLimit: null,
    // A thread keeps its own from when it started; the composer shows and changes those rather than the app's.
    threadPolicy: own?.policy ?? null,
    threadNetwork: own?.network ?? null,
    threadEffort: null,
    threadSubagentModelId: settings.model(own?.subagentModelId)?.id ?? null,
    threadSubagentEffort: own?.subagentEffort ?? null,
    pricing: threadPricing(ctx, threadId),
    spend: threadId ? ctx.usage.spend(threadId) : null,
    sandbox: null,
    error: null,
    errorSource: null,
    events: threadId && withEvents ? ctx.threads.events(threadId) : [],
    ...(withEvents ? {} : {eventsOmitted: true}),
    queued: threadId ? ctx.queue.list(threadId) : [],
  };

  if (!projectId) return info;

  try {
    const {label, contextWindow, threadContextLimit, effort, sandbox} =
      ctx.runtime(projectId, threadId);

    return {
      ...info,
      modelLabel: label,
      contextWindow,
      threadContextLimit,
      // What it runs at: its own effort, unless its model doesn't offer that level.
      threadEffort: own?.effort ? effort : null,
      sandbox: sandbox.description,
    };
  } catch (err) {
    return {
      ...info,
      error: (err as Error).message,
      errorSource:
        err instanceof ProjectError
          ? 'project'
          : err instanceof CloudSetupError
            ? 'cloud'
            : 'settings',
    };
  }
}

/** The prices of the model a thread runs on, or of the default model when there's no thread yet. */
export function threadPricing(
  ctx: Pick<AppContext, 'settings' | 'store' | 'catalog'>,
  threadId: string | null,
): ModelPricing | null {
  const model = ctx.settings.modelFor(
    threadId ? ctx.store.thread(threadId)?.modelId : null,
  );

  const cost =
    model &&
    ctx.catalog[model.providerId]?.models.find(m => m.id === model.modelId)
      ?.cost;

  return model && cost ? {modelName: model.name, ...cost} : null;
}

/**
 * The prices of a model by its id, e.g. "anthropic/claude-haiku-4-5": one the user added, or else straight from the
 * catalog, as the provider's small models that observational memory can run on needn't be added.
 */
export function modelPricing(
  ctx: Pick<AppContext, 'settings' | 'catalog'>,
  id: string,
): ModelPricing | null {
  const added = ctx.settings.model(id);
  const slash = id.indexOf('/');
  const providerId = added?.providerId ?? id.slice(0, slash);
  const modelId = added?.modelId ?? id.slice(slash + 1);
  const listed = ctx.catalog[providerId]?.models.find(m => m.id === modelId);

  return listed?.cost
    ? {modelName: added?.name ?? listed.name, ...listed.cost}
    : null;
}
