import type {ThreadMeta} from '../stores/workspace-store';

/**
 * The thread listed before `thread` in the sidebar (newest first): the next newer one in the same place (project,
 * worktree and machine), not archived. Automation runs aren't listed there, so archiving one has nothing to move on to.
 */
export function threadBefore(
  threads: readonly ThreadMeta[],
  thread: ThreadMeta,
): ThreadMeta | undefined {
  return closest(
    listedWith(threads, thread).filter(t => t.createdAt > thread.createdAt),
    (a, b) => a.createdAt < b.createdAt,
  );
}

/** The thread listed after `thread` in the sidebar: the next older one in the same place. */
export function threadAfter(
  threads: readonly ThreadMeta[],
  thread: ThreadMeta,
): ThreadMeta | undefined {
  return closest(
    listedWith(threads, thread).filter(t => t.createdAt < thread.createdAt),
    (a, b) => a.createdAt > b.createdAt,
  );
}

/** The other threads the sidebar lists alongside `thread`; none for an automation run, which isn't listed. */
function listedWith(
  threads: readonly ThreadMeta[],
  thread: ThreadMeta,
): ThreadMeta[] {
  if (thread.automationId || thread.reviewOf) return [];

  return threads.filter(
    t =>
      t.id !== thread.id &&
      !t.archivedAt &&
      !t.automationId &&
      !t.reviewOf &&
      t.projectId === thread.projectId &&
      t.worktreeId === thread.worktreeId &&
      t.placement === thread.placement,
  );
}

function closest(
  threads: ThreadMeta[],
  nearer: (a: ThreadMeta, b: ThreadMeta) => boolean,
): ThreadMeta | undefined {
  return threads.reduce<ThreadMeta | undefined>(
    (best, t) => (!best || nearer(t, best) ? t : best),
    undefined,
  );
}
