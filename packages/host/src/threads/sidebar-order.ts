import type {ThreadMeta} from '../stores/workspace-store';

/**
 * What opens when `thread` is archived while open, as its project's column lists them (most recently active first):
 * the thread below it, the one above when it was the last, or none when it was the only one. Automation runs, agent
 * reviews and bots' own threads aren't listed there, so archiving one has nothing to move on to. The sidebar passes its own pick when the
 * thread is archived from a list; this is for the rest (the tab's menu, the changes bar).
 */
export function threadAfterArchive(
  threads: readonly ThreadMeta[],
  thread: ThreadMeta,
): ThreadMeta | undefined {
  if (thread.automationId || thread.reviewOf || thread.privateTo)
    return undefined;
  const list = threads
    .filter(
      t =>
        t.id === thread.id ||
        (!t.archivedAt &&
          !t.automationId &&
          !t.reviewOf &&
          !t.privateTo &&
          t.projectId === thread.projectId),
    )
    .toSorted((a, b) => b.updatedAt - a.updatedAt);

  const i = list.findIndex(t => t.id === thread.id);
  if (i === -1) return undefined;

  return list[i + 1] ?? list[i - 1];
}
