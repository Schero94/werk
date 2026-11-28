import type {
  Placement,
  Project,
  ThreadSummary,
  Workspace,
  WorktreeStatus,
} from '@n8n-loop/protocol/host-api/types';

/**
 * The threads a project's sidebar rows count: runs of the old automations are listed with the bot that took each over,
 * and a bot's own threads are opened from its conversation.
 */
export const sidebarThreads = (
  workspace: Workspace,
  projectId: string,
): ThreadSummary[] =>
  workspace.threads.filter(
    t =>
      t.projectId === projectId &&
      !t.archivedAt &&
      !t.automationId &&
      !t.reviewOf &&
      !t.privateTo,
  );

/**
 * What says a project's places changed: a turn finishing, a worktree added or removed. Running threads only count once
 * they settle, so a burst of agents starting doesn't ask git again for every one of them.
 */
export const placesSignature = (
  project: Project,
  threads: readonly ThreadSummary[],
): string =>
  [
    project.worktrees.map(w => w.id).join(),
    ...threads
      .filter(t => t.status !== 'running')
      .map(t => `${t.id}${t.status}${t.updatedAt}`),
  ].join('|');

/**
 * The machine holding a project's own checkout, whose git decides whether the project has places and names its
 * threads: this computer, or on a cloud-only server (no computer of its own) the project's cloud machine.
 */
export const homePlacement = (workspace: Workspace): Placement =>
  workspace.local === false ? 'cloud' : 'local';

/** A project with no git (and no worktrees) is one row: it has no branches or places to list under it. */
export const isPlainProject = (
  status: WorktreeStatus | null,
  project: Project,
): boolean => status?.git !== true && project.worktrees.length === 0;
