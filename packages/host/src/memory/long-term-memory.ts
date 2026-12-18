import {renderMemory} from '@n8n-loop/core';
import {
  type MemoryScope,
  type MemoryStore,
  memoryScopeKey,
  workspaceGroupMemoryScope,
} from '@n8n-loop/protocol';

import type {WorkspaceStore} from '../stores/workspace-store';

export interface ProjectMemoryScopes {
  /**
   * Where facts about the project go: the project's own, keyed on its id, so a renamed or moved repository (a changed
   * remote) doesn't leave its memory behind.
   */
  project: MemoryScope;
  /** Only present for a specific thread, never for workspace-wide maintenance. */
  group?: MemoryScope;
  /**
   * The thread's project read again now, or undefined when the thread is gone: `group` is from when the scopes were
   * made, and the thread's worktree can move to another project (or its project be deleted) since.
   */
  currentGroup?: () => MemoryScope | undefined;
  /** Other memories its threads read too; none today. */
  alsoRead: MemoryScope[];
}

/** Whether the project's threads use long-term memory; on unless the user turned it off. */
export function memoryOn(store: WorkspaceStore, projectId: string): boolean {
  return !store.projects.find(p => p.id === projectId)?.memoryOff;
}

export function threadMemoryGroupId(
  store: WorkspaceStore,
  projectId: string,
  threadId: string,
): string {
  const worktreeId = store.thread(threadId)?.worktreeId;
  if (!worktreeId) return 'default';

  return (
    store.projects
      .find(p => p.id === projectId)
      ?.groups?.find(g => g.worktreeIds.includes(worktreeId))?.id ?? 'default'
  );
}

export function projectMemoryScopes(
  store: WorkspaceStore,
  projectId: string,
  threadId?: string,
): ProjectMemoryScopes {
  const scopes: ProjectMemoryScopes = {
    project: {kind: 'project', projectId},
    alsoRead: [],
  };

  if (threadId) {
    const current = () =>
      workspaceGroupMemoryScope(
        projectId,
        threadMemoryGroupId(store, projectId, threadId),
      );

    scopes.group = current();
    scopes.currentGroup = () =>
      store.thread(threadId) ? current() : undefined;
  }

  return scopes;
}

/** What the Observer is shown, so it doesn't suggest keeping facts memory already has. */
export async function longTermForObserver(
  memory: MemoryStore,
  scopes: ProjectMemoryScopes,
): Promise<string> {
  const all: MemoryScope[] = [
    {kind: 'user'},
    scopes.project,
    ...(scopes.group ? [scopes.group] : []),
    ...scopes.alsoRead,
  ];

  return renderMemory(
    await Promise.all(
      all.map(async scope => ({
        title: memoryScopeKey(scope),
        entries: await memory.find({scopes: [scope], limit: 200}),
      })),
    ),
  );
}
