import {pushSnapshot, snapshotThread} from '@rokura/host';

import type {SettingsStore} from './stores/settings-store';
import type {WorkspaceStore} from './stores/workspace-store';

/** The git checkouts a thread works in that are its own: a worktree's repositories. Local threads share the user's. */
function threadRepoDirs(store: WorkspaceStore, threadId: string): string[] {
  const meta = store.thread(threadId);
  if (!meta?.worktreeId) return [];

  const worktree = store
    .project(meta.projectId)
    ?.worktrees?.find(w => w.id === meta.worktreeId);

  return worktree?.repos.map(r => r.path) ?? [];
}

/**
 * Saves each worktree thread's files to `refs/rokura/<thread>` after its turns and when the app quits, so the thread can
 * be rebuilt from the repository alone. Pushes them to `origin` only when the user turned that on.
 */
export class ThreadSnapshots {
  /** The snapshot running or queued per thread; a new request waits for the one before it. */
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly store: WorkspaceStore,
    private readonly settings: SettingsStore,
    private readonly log: (message: string) => void = m => console.warn(m),
  ) {}

  /** Snapshots the thread in the background; failures are logged, never thrown at the turn. */
  request(threadId: string): Promise<void> {
    const before = this.pending.get(threadId) ?? Promise.resolve();
    const next = before.then(() => this.take(threadId));
    this.pending.set(threadId, next);
    void next.finally(() => {
      if (this.pending.get(threadId) === next) this.pending.delete(threadId);
    });

    return next;
  }

  /** Snapshots the given threads and waits for those and every snapshot already under way, e.g. before quitting. */
  async flush(threadIds: readonly string[]): Promise<void> {
    for (const id of threadIds) void this.request(id);
    await Promise.all(this.pending.values());
  }

  private async take(threadId: string): Promise<void> {
    const push = this.settings.pushSnapshots;

    for (const dir of threadRepoDirs(this.store, threadId)) {
      try {
        const result = await snapshotThread({dir, threadId});

        if (result.status === 'skipped') {
          this.log(
            `Snapshot of ${threadId} in ${dir} skipped: ${result.reason}`,
          );
          continue;
        }

        if (push && result.status === 'saved')
          await pushSnapshot(dir, threadId);
      } catch (err) {
        this.log(
          `Snapshot of ${threadId} in ${dir} failed: ${(err as Error).message}`,
        );
      }
    }
  }
}
