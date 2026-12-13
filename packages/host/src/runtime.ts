import {existsSync} from 'node:fs';
import {basename} from 'node:path';

import {
  type Catalog,
  DEFAULT_SMALL_MODELS,
  effectiveContextWindow,
  type MemoryModel,
  type SubagentModel,
  memoryLimits,
  type ModelConfig,
  type ModelKeys,
  minimalReasoning,
  modelInputs,
  resolveModel,
  titleModelConfig,
  type UsageTags,
} from '@n8n-loop/core';
import {allowedFolders, type PermissionRule} from '@n8n-loop/protocol';
import type {Sandbox, SandboxFactory} from '@n8n-loop/sandbox';

import {CloudSetupError, type CloudThreads} from './cloud/cloud';
import {sourceProblem, worktreeProblem} from './sources';
import type {SettingsStore} from './stores/settings-store';
import type {StoredProject, WorkspaceStore} from './stores/workspace-store';
import type {ThreadMeta} from './stores/workspace/types';
import {chooseModel, type ModelRequest} from './threads/thread-defaults';

/** The agent can't run because of the project, so the fix lives on the project page rather than in settings. */
export class ProjectError extends Error {}
export {CloudSetupError};

export type Runtime = ReturnType<typeof resolveRuntime>;

/** The model and sandbox for a thread (or a blank one) in a project, or why the agent can't run there. */
export function resolveRuntime(
  settings: SettingsStore,
  store: WorkspaceStore,
  catalog: Catalog,
  sandboxes: SandboxFactory,
  projectId: string,
  threadId: string | null,
  cloud?: CloudThreads,
  /** Folders outside the project a local sandbox may write, e.g. where learned skills' scripts keep state. */
  writable: readonly string[] = [],
  /** Additional permission rules for this project (e.g. a bot's own rules) whose allowed folders open in the sandbox. */
  extraRules: readonly PermissionRule[] = [],
  /** A bot's own scratch folder on this host; bots run locally here rather than in a project cloud machine. */
  botDir?: string,
) {
  const project = store.project(projectId);
  if (!project) throw new ProjectError('Project not found.');
  // A cloud-only host has nowhere else to run, so a draft left at the store's default 'local' is still a cloud thread.
  // Bots' own places are scratch folders without git repos, so they run locally in their bot folder.
  const placement = botDir
    ? 'local'
    : cloud?.only
      ? 'cloud'
      : store.placement(threadId);

  let sandbox: Sandbox;

  if (placement === 'cloud') {
    if (!cloud) throw new Error('This host has no cloud sandboxes.');
    // Turned off, or a missing Daytona key or GitHub token, are settings problems, not the project's: thrown so the
    // page offers Settings.
    const problem = cloud.setupProblem();
    if (problem) throw new CloudSetupError(problem);

    try {
      sandbox = cloud.sandbox(projectId, threadId);
    } catch (err) {
      throw new ProjectError((err as Error).message);
    }
  } else
    sandbox = localSandbox(
      settings,
      store,
      sandboxes,
      project,
      threadId,
      writable,
      extraRules,
      botDir,
      Boolean(cloud?.only),
    );

  const thread = threadId ? store.thread(threadId) : undefined;
  const config = settings.modelFor(thread?.modelId);
  if (!config) throw new Error('No models are enabled. Add one in Settings.');
  const {config: connected, keys, env} = settings.connection(config.id)!;
  const effort = threadEffort(connected, thread?.effort);
  // Calls on it are the thread's in the usage ledger: the agent's unless a scope says otherwise (subagents, memory).
  const tags = threadId ? {threadId, projectId} : {projectId};
  const resolved = resolveModel(
    {...connected, effort},
    keys,
    env,
    {},
    {
      feature: 'agent',
      ...tags,
    },
  );

  return {
    ...resolved,
    contextWindow: effectiveContextWindow(config, thread?.contextLimit),
    /** The thread's own cap, if it has one, which the composer's picker shows as chosen. */
    threadContextLimit: thread?.contextLimit ?? null,
    modelId: config.id,
    /** The reasoning effort its calls use: the thread's own, when it has one the model offers, else the model's. */
    effort,
    /** The model's name on its own, e.g. "Claude Sonnet 4.5", where `label` also names the provider. */
    modelName: config.name,
    inputs: modelInputs(catalog, config),
    placement,
    sandbox,
    memoryModel: resolveMemoryModel(
      settings,
      catalog,
      {config: connected, keys, env},
      tags,
    ),
  };
}

/** A thread's own effort when its model offers it (a bot's conversation keeps one), else the model's setting. */
function threadEffort(
  config: ModelConfig,
  own: string | undefined,
): string | null {
  return own && config.reasoning?.levels.includes(own) ? own : config.effort;
}

/** The thread's sandbox on this computer, in its worktree or the project's own folders, or why it can't have one. */
function localSandbox(
  settings: SettingsStore,
  store: WorkspaceStore,
  sandboxes: SandboxFactory,
  project: StoredProject,
  threadId: string | null,
  writable: readonly string[] = [],
  extraRules: readonly PermissionRule[] = [],
  botDir?: string,
  cloudOnly = false,
): Sandbox {
  let mounts: {name: string; path: string}[];

  if (botDir && cloudOnly) {
    // On a cloud-only host, synced bots only mount their own scratch folder on this container, never desktop paths.
    mounts = [{name: basename(botDir) || 'bot', path: botDir}];
  } else if (
    botDir &&
    project.sources.some(s => s.kind === 'folder' && !s.path)
  ) {
    // A bot synced from another host has unbound folder sources (`path: ''`); mount any valid folders plus its scratch dir.
    const valid = store
      .mounts(project.id, threadId)
      .filter(m => m.path && existsSync(m.path));

    mounts = valid.some(m => m.path === botDir)
      ? valid
      : [...valid, {name: basename(botDir) || 'bot', path: botDir}];
  } else {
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

    mounts = store.mounts(project.id, threadId);

    if (mounts.length === 0) {
      const hasUnboundFolder = project.sources.some(
        s => s.kind === 'folder' && !s.path,
      );

      throw new ProjectError(
        hasUnboundFolder
          ? 'This project has no local folder linked on this computer. Switch to Cloud or edit the project to choose a local folder.'
          : project.sources.length
            ? "This project's repositories can only be worked on in cloud threads."
            : 'This project has no folders. Edit it to add one.',
      );
    }
  }

  const network =
    (threadId && store.thread(threadId)?.network) || settings.network;

  const sandbox = sandboxes({
    mounts,
    allowNetwork: network,
    isolation: settings.sandbox ? 'auto' : 'none',
  });

  // Folders outside the project the user always allows are open from the start, so shell commands can write there too.
  for (const dir of [
    ...allowedFolders([...extraRules, ...settings.rules], project.id),
    ...writable,
  ])
    sandbox.allowFolder?.(dir);

  return sandbox;
}

const SMALL_MODEL_IDS = new Set(Object.values(DEFAULT_SMALL_MODELS));

function isDefaultSmallModel(config: ModelConfig): boolean {
  if (DEFAULT_SMALL_MODELS[config.providerId] === config.modelId) return true;
  const leaf = config.modelId.split('/').pop() ?? config.modelId;

  return SMALL_MODEL_IDS.has(leaf);
}

/**
 * The model observational memory's Observer and Reflector run on: the observer model the user picked, else the small
 * model they picked, else the thread provider's own small one (as for thread titles), else an enabled small model
 * (preferring the same provider/gateway before another connected provider). When none of those can be called, the
 * thread's model at its lowest reasoning effort: memory calls are quick jobs.
 */
export function resolveMemoryModel(
  settings: Pick<
    SettingsStore,
    'observerModel' | 'smallModel' | 'models' | 'connection'
  >,
  catalog: Catalog,
  thread: {config: ModelConfig; keys?: ModelKeys; env?: NodeJS.ProcessEnv},
  tags: UsageTags,
): MemoryModel | undefined {
  const ready = (
    config: ModelConfig,
    keys?: ModelKeys,
    env?: NodeJS.ProcessEnv,
  ): MemoryModel => {
    // Each Observer and Reflector request is read once, so none of it is cached.
    const {model, providerOptions} = resolveModel(
      config,
      keys,
      env,
      {oneShot: true},
      tags,
    );

    // Its own window, not the thread's cap: that limits what the agent is sent, not what the Observer can read.
    return {
      id: config.id,
      model,
      providerOptions,
      contextWindow: effectiveContextWindow(config),
      // What it can write a reply and may think, so a rewrite is sized and timed to fit.
      ...memoryLimits(config),
    };
  };

  const candidates: Array<{
    config: ModelConfig;
    keys?: ModelKeys;
    env?: NodeJS.ProcessEnv;
  }> = [];

  const chosen = settings.observerModel ?? settings.smallModel;

  if (chosen) {
    const conn = settings.connection(chosen.id);
    if (conn) candidates.push({...conn, config: minimalReasoning(conn.config)});
  } else {
    const providerSmall = titleModelConfig(catalog, thread.config);

    if (providerSmall.modelId !== thread.config.modelId) {
      candidates.push({...thread, config: providerSmall});
    } else if (!isDefaultSmallModel(thread.config)) {
      // Gateways like Bifrost or OpenRouter aren't in DEFAULT_SMALL_MODELS: prefer an enabled small model on the same
      // provider, then any other enabled small model, before falling back to the thread's flagship model.
      const smalls = settings.models
        .filter(isDefaultSmallModel)
        .sort(
          (a, b) =>
            Number(b.providerId === thread.config.providerId) -
            Number(a.providerId === thread.config.providerId),
        );

      for (const m of smalls) {
        const conn = settings.connection(m.id);
        if (conn)
          candidates.push({...conn, config: minimalReasoning(conn.config)});
      }
    }
  }

  for (const candidate of candidates) {
    try {
      return ready(candidate.config, candidate.keys, candidate.env);
    } catch (err) {
      console.warn(
        `Observational memory falls back from ${candidate.config.id}: ${(err as Error).message}`,
      );
    }
  }

  try {
    return ready(minimalReasoning(thread.config), thread.keys, thread.env);
  } catch {
    // The thread can't run on it either; its own resolution reports why.
    return undefined;
  }
}

/**
 * The model the user picked for subagents, for the thread or else the app, ready to call, at the thread's subagent
 * effort when that model offers it. With no model picked but an effort, the thread's own model at that effort; with
 * neither, undefined, to run them as the thread runs.
 */
export function resolveSubagentModel(
  settings: SettingsStore,
  thread?: Pick<
    ThreadMeta,
    'id' | 'projectId' | 'modelId' | 'subagentModelId' | 'subagentEffort'
  >,
) {
  const config =
    settings.subagentModelFor(thread?.subagentModelId) ??
    (thread?.subagentEffort ? settings.modelFor(thread.modelId) : undefined);

  if (!config) return undefined;
  const {config: connected, keys, env} = settings.connection(config.id)!;
  const effort = threadEffort(connected, thread?.subagentEffort);

  try {
    const {model, providerOptions, modelHarness} = resolveModel(
      {...connected, effort},
      keys,
      env,
      {},
      {
        feature: 'subagent',
        ...(thread ? {threadId: thread.id, projectId: thread.projectId} : {}),
      },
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

/**
 * The model one subagent runs on when the agent asked for another model, effort or context limit for it. Whatever it
 * didn't ask for comes from the thread's subagents: their model (else the thread's), their effort (else the thread's,
 * where the model offers it) and the thread's context window, up to the model's. Throws, saying why, when the request
 * doesn't fit what's enabled or the model has no key.
 */
export function resolveRequestedSubagentModel(
  settings: SettingsStore,
  thread: Pick<
    ThreadMeta,
    | 'id'
    | 'projectId'
    | 'modelId'
    | 'effort'
    | 'contextLimit'
    | 'subagentModelId'
    | 'subagentEffort'
  >,
  request: ModelRequest,
): SubagentModel {
  const subagentModel = settings.subagentModelFor(thread.subagentModelId);
  const choice = chooseModel(
    settings,
    {
      modelId: subagentModel?.id ?? thread.modelId,
      effort: thread.subagentEffort ?? thread.effort,
      contextLimit: thread.contextLimit,
    },
    request,
  );

  const {config: connected, keys, env} = settings.connection(choice.model.id)!;
  const {model, providerOptions, modelHarness} = resolveModel(
    {...connected, ...(choice.effort && {effort: choice.effort})},
    keys,
    env,
    {},
    {feature: 'subagent', threadId: thread.id, projectId: thread.projectId},
  );

  return {
    model,
    modelName: choice.model.name,
    providerOptions,
    modelHarness,
    contextWindow: effectiveContextWindow(connected, choice.contextLimit),
  };
}
