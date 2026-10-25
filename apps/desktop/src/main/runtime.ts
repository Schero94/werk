import { type Catalog, modelInputs, resolveModel } from "@rokura/core";
import { LocalSandbox } from "@rokura/sandbox";
import { artifactProblem, worktreeProblem } from "./artifacts";
import type { SettingsStore } from "./stores/settings-store";
import type { WorkspaceStore } from "./stores/workspace-store";

/** The agent can't run because of the project, so the fix lives on the project page rather than in settings. */
export class ProjectError extends Error {}

export type Runtime = ReturnType<typeof resolveRuntime>;

/** The model and sandbox for a thread (or a blank one) in a project, or why the agent can't run there. */
export function resolveRuntime(
  settings: SettingsStore,
  store: WorkspaceStore,
  catalog: Catalog,
  projectId: string,
  threadId: string | null,
) {
  const project = store.project(projectId);
  if (!project) throw new ProjectError("Project not found.");
  const problem = project.artifacts.map(artifactProblem).find(Boolean);
  if (problem) throw new ProjectError(`${problem}. Edit the project to remove or replace it.`);
  const worktreeId = threadId ? store.thread(threadId)?.worktreeId : store.draftWorktreeId;
  if (worktreeId) {
    const worktree = project.worktrees?.find((w) => w.id === worktreeId);
    if (!worktree) throw new ProjectError("This thread's worktree no longer exists.");
    const broken = worktreeProblem(worktree, project.artifacts);
    if (broken) throw new ProjectError(`${broken}. Remove the worktree to move its threads to Local.`);
  }
  const mounts = store.mounts(projectId, threadId);
  if (mounts.length === 0) throw new ProjectError("This project has no folders. Edit it to add one.");
  const config = settings.modelFor(threadId ? store.thread(threadId)?.modelId : undefined);
  if (!config) throw new Error("No models are enabled. Add one in Settings.");
  const { config: connected, keys, env } = settings.connection(config.id)!;
  const resolved = resolveModel(connected, keys, env);
  return {
    ...resolved,
    modelId: config.id,
    /** The model's name on its own, e.g. "Claude Sonnet 4.5", where `label` also names the provider. */
    modelName: config.name,
    inputs: modelInputs(catalog, config),
    sandbox: new LocalSandbox({ mounts, allowNetwork: settings.network }),
  };
}

/** The model the user picked for subagents, ready to call, or undefined to run them on the thread's model. */
export function resolveSubagentModel(settings: SettingsStore) {
  const config = settings.subagentModel;
  if (!config) return undefined;
  const { config: connected, keys, env } = settings.connection(config.id)!;
  try {
    const { model, providerOptions, modelHarness } = resolveModel(connected, keys, env);
    return { model, modelName: config.name, providerOptions, modelHarness };
  } catch (err) {
    // A subagent model without a key shouldn't stop the thread itself from running.
    console.warn(`Subagents fall back to the thread's model: ${(err as Error).message}`);
    return undefined;
  }
}
