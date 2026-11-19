/**
 * Starting a worktree from outside the sidebar, e.g. the command palette. The dialog and what follows it (the busy
 * state, the notice, refreshing the places) belong to the project's places in the sidebar, so each git project
 * registers how to open its dialog here, and others ask for it by project.
 */
const openers = new Map<string, () => void>();

/** Called by a git project's places; returns the function that takes it back. */
export function registerNewWorktree(
  projectId: string,
  open: () => void,
): () => void {
  openers.set(projectId, open);

  return () => {
    if (openers.get(projectId) === open) openers.delete(projectId);
  };
}

/** Whether the project can start a worktree now: it's a git repository whose places are in the sidebar. */
export function canNewWorktree(projectId: string): boolean {
  return openers.has(projectId);
}

/** Opens the project's new worktree dialog; false when it has none. */
export function requestNewWorktree(projectId: string): boolean {
  const open = openers.get(projectId);
  open?.();

  return Boolean(open);
}
