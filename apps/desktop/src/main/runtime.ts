import {
  type Catalog,
  effectiveContextWindow,
  type MemoryModel,
  type ModelConfig,
  type ModelKeys,
  minimalReasoning,
  modelInputs,
  resolveModel,
  titleModelConfig,
} from '@rokura/core';
import type {SandboxFactory} from '@rokura/sandbox';

import {sourceProblem, worktreeProblem} from './sources';
import type {SettingsStore} from './stores/settings-store';
import type {WorkspaceStore} from './stores/workspace-store';

/** The agent can't run because of the project, so the fix lives on the project page rather than in settings. */
export class ProjectError extends Error {}

export type Runtime = ReturnType<typeof resolveRuntime>;

/** The model and sandbox for a thread (or a blank one) in a project, or why the agent can't run there. */
export function resolveRuntime(
  settings: SettingsStore,
  store: WorkspaceStore,
  catalog: Catalog,
  sandboxes: SandboxFactory,
  projectId: string,
  threadId: string | null,
) {
  const project = store.project(projectId);
  if (!project) throw new ProjectError('Project not found.');
  const problem = project.sources.map(sourceProblem).find(Boolean);
  if (problem)
    throw new ProjectError(
      `${problem}. Edit the project to remove or replace it.`,
    );
  const worktreeId = threadId
    ? store.thread(threadId)?.worktreeId
    : store.draftWorktreeId;

  if (worktreeId) {
    const worktree = project.worktrees?.find(w => w.id === worktreeId);
    if (!worktree)
      throw new ProjectError("This thread's worktree no longer exists.");
    const broken = worktreeProblem(worktree, project.sources);
    if (broken)
      throw new ProjectError(
        `${broken}. Remove the worktree to move its threads to Local.`,
      );
  }

  const mounts = store.mounts(projectId, threadId);
  if (mounts.length === 0)
    throw new ProjectError('This project has no folders. Edit it to add one.');
  const thread = threadId ? store.thread(threadId) : undefined;
  const config = settings.modelFor(thread?.modelId);
  if (!config) throw new Error('No models are enabled. Add one in Settings.');
  const {config: connected, keys, env} = settings.connection(config.id)!;
  const resolved = resolveModel(connected, keys, env);

  return {
    ...resolved,
    contextWindow: effectiveContextWindow(config, thread?.contextLimit),
    /** The thread's own cap, if it has one, which the composer's picker shows as chosen. */
    threadContextLimit: thread?.contextLimit ?? null,
    modelId: config.id,
    /** The model's name on its own, e.g. "Claude Sonnet 4.5", where `label` also names the provider. */
    modelName: config.name,
    inputs: modelInputs(catalog, config),
    sandbox: sandboxes({mounts, allowNetwork: settings.network}),
    memoryModel: resolveMemoryModel(settings, catalog, {
      config: connected,
      keys,
      env,
    }),
  };
}

/**
 * The model observational memory's Observer and Reflector run on: the observer model the user picked, else the small
 * model they picked, else the thread provider's own small one, as for thread titles. When none of those can be called,
 * the thread's model, at its lowest reasoning effort: the memory's calls are quick jobs.
 */
function resolveMemoryModel(
  settings: SettingsStore,
  catalog: Catalog,
  thread: {config: ModelConfig; keys?: ModelKeys; env?: NodeJS.ProcessEnv},
): MemoryModel | undefined {
  const ready = (
    config: ModelConfig,
    keys?: ModelKeys,
    env?: NodeJS.ProcessEnv,
  ): MemoryModel => {
    const {model, providerOptions} = resolveModel(config, keys, env);

    // Its own window, not the thread's cap: that limits what the agent is sent, not what the Observer can read.
    return {
      id: config.id,
      model,
      providerOptions,
      contextWindow: effectiveContextWindow(config),
    };
  };

  try {
    const chosen = settings.observerModel ?? settings.smallModel;
    const connection = chosen ? settings.connection(chosen.id) : thread;

    if (connection) {
      const config = chosen
        ? minimalReasoning(connection.config)
        : titleModelConfig(catalog, connection.config);

      return ready(config, connection.keys, connection.env);
    }
  } catch (err) {
    console.warn(
      `Observational memory falls back to the thread's model: ${(err as Error).message}`,
    );
  }

  try {
    return ready(minimalReasoning(thread.config), thread.keys, thread.env);
  } catch {
    // The thread can't run on it either; its own resolution reports why.
    return undefined;
  }
}

/** The model the user picked for subagents, ready to call, or undefined to run them on the thread's model. */
export function resolveSubagentModel(settings: SettingsStore) {
  const config = settings.subagentModel;
  if (!config) return undefined;
  const {config: connected, keys, env} = settings.connection(config.id)!;

  try {
    const {model, providerOptions, modelHarness} = resolveModel(
      connected,
      keys,
      env,
    );

    return {model, modelName: config.name, providerOptions, modelHarness};
  } catch (err) {
    // A subagent model without a key shouldn't stop the thread itself from running.
    console.warn(
      `Subagents fall back to the thread's model: ${(err as Error).message}`,
    );

    return undefined;
  }
}
