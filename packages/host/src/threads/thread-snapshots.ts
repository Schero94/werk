import {pushSnapshot, snapshotThread} from '../git/snapshot';
import type {SettingsStore} from '../stores/settings-store';
import type {WorkspaceStore} from '../stores/workspace-store';
import type {LiveRepo} from './turn-history';

/**
 * Saves each thread's files to `refs/rokura/<thread>` after its turns and when the app quits, and records what each turn
 * changed in the thread's turn history, so the thread can be rebuilt on another checkout or device. Pushes snapshots to
 * `origin` only when the user turned that on.
 */
export class ThreadSnapshots {
  /** The snapshot running or queued per thread; a new request waits for the one before it. */
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly store: WorkspaceStore,
    private readonly settings: SettingsStore,
    /** The repositories the thread works in, wherever they are: this laptop, or a cloud sandbox. */
    private readonly repos: (threadId: string) => Promise<LiveRepo[]>,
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

  /** Waits for the thread's snapshots under way, e.g. before rebuilding it elsewhere. */
  async settle(threadId: string): Promise<void> {
    await this.pending.get(threadId);
  }

  private async take(threadId: string): Promise<void> {
    if (!this.store.thread(threadId)) return;
    const push = this.settings.pushSnapshots;
    const keep = this.settings.turnHistoryBytes;
    const history = this.store.turnHistory(threadId);
    const turn = (history.read().turns.at(-1)?.turn ?? 0) + 1;
    const taken: Parameters<typeof history.record>[1] = [];
    let repos: LiveRepo[];

    try {
      repos = await this.repos(threadId);
    } catch (err) {
      this.log(`Snapshot of ${threadId} failed: ${(err as Error).message}`);

      return;
    }

    for (const repo of repos) {
      try {
        const result = await snapshotThread({
          dir: repo.dir,
          threadId,
          host: repo.host,
          ...(keep > 0 && {turn}),
        });

        if (result.status === 'skipped') {
          this.log(
            `Snapshot of ${threadId} in ${repo.dir} skipped: ${result.reason}`,
          );

          continue;
        }

        const branch = await repo.host
          .git(result.root, ['symbolic-ref', '--quiet', '--short', 'HEAD'])
          .catch(() => null);

        taken.push({
          repo,
          root: result.root,
          commit: result.commit,
          tree: result.tree,
          base: result.base,
          branch: branch || null,
        });

        if (push && result.status === 'saved')
          await pushSnapshot(repo.dir, threadId, 'origin', repo.host);
      } catch (err) {
        this.log(
          `Snapshot of ${threadId} in ${repo.dir} failed: ${(err as Error).message}`,
        );
      }
    }

    if (keep <= 0 || taken.length === 0) return;

    // A turn that changed nothing since the last one adds nothing to the history.
    const last = history.read().turns.at(-1);
    if (last && taken.every(t => last.repos[t.repo.key]?.commit === t.commit))
      return;

    try {
      await history.record(turn, taken, keep);
    } catch (err) {
      this.log(
        `Recording turn ${turn} of ${threadId} failed: ${(err as Error).message}`,
      );
    }
  }
}
