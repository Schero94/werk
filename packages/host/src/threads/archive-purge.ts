import {rmSync} from 'node:fs';
import {join, resolve, sep} from 'node:path';

import type {AppContext} from '../app-context';
import {deleteThreadBlobs} from '../data/blob-sync';
import type {DocumentStore} from '../data/storage';
import {VIEW_STATE_DOC} from '../view-state';

/** Archived threads older than this are automatically purged along with their blobs and orphaned worktrees. */
export const ARCHIVE_RETENTION_DAYS = 7;
export const ARCHIVE_RETENTION_MS =
  ARCHIVE_RETENTION_DAYS * 24 * 60 * 60 * 1000;

/** Wait briefly after host boot before running the first purge so startup stays instant. */
const PURGE_STARTUP_DELAY_MS = 30_000;

/** How often a long-lived host checks for newly expired archived threads. */
const PURGE_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface ArchivePurgeResult {
  deletedThreads: string[];
  removedWorktrees: string[];
}

export interface ArchivePurgeOptions {
  /** Current timestamp in ms (defaults to `Date.now()`). */
  now?: number;
  /** Retention window in ms (defaults to `ARCHIVE_RETENTION_MS`, 7 days). */
  retentionMs?: number;
  /** Removes an orphaned worktree (even if dirty). Defaults to removing local dirs under `<dataDir>/worktrees`. */
  removeWorktree?: (
    projectId: string,
    worktreeId: string,
  ) => unknown | Promise<unknown>;
}

/** Removes deleted thread IDs from unsent composer drafts in `view-state.json`, if present. */
export async function pruneThreadDrafts(
  documents: DocumentStore,
  threadIds: readonly string[],
): Promise<boolean> {
  if (threadIds.length === 0) return false;
  const raw = await documents.read(VIEW_STATE_DOC);
  if (!raw) return false;

  let parsed: Record<string, unknown>;

  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value))
      return false;
    parsed = value as Record<string, unknown>;
  } catch {
    return false;
  }

  let changed = false;

  for (const field of ['drafts', 'draftsAt'] as const) {
    const map = parsed[field];
    if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
    const record = map as Record<string, unknown>;

    for (const id of threadIds) {
      if (Object.prototype.hasOwnProperty.call(record, id)) {
        delete record[id];
        changed = true;
      }
    }
  }

  if (changed) {
    await documents.write(VIEW_STATE_DOC, JSON.stringify(parsed, null, 2));
  }

  return changed;
}

/** Fallback removal for local worktree directories when git can no longer reach the parent repository. */
function forceRemoveLocalWorktreeFallback(
  ctx: AppContext,
  projectId: string,
  worktreeId: string,
): void {
  const project = ctx.store.project(projectId);
  const worktree = project?.worktrees?.find(w => w.id === worktreeId);
  if (!worktree) return;

  const placement = worktree.placement ?? 'local';

  if (placement === 'local') {
    const worktreesRoot = resolve(join(ctx.env.dataDir, 'worktrees'));

    for (const repo of worktree.repos) {
      const target = resolve(repo.path);

      if (target.startsWith(worktreesRoot + sep)) {
        rmSync(target, {recursive: true, force: true});
      }
    }

    ctx.places?.closePlace({projectId, worktreeId});
  } else {
    ctx.terminals.closePlace({projectId, worktreeId});
  }

  ctx.store.removeWorktree(projectId, worktreeId);
}

/**
 * Deletes every non-bot, idle thread whose `archivedAt` is older than `retentionMs` (default 7 days), including its
 * database rows, local/legacy files, cloud blobs, snapshots, drafts, and any worktrees left with zero threads.
 */
export async function purgeExpiredArchivedThreads(
  ctx: AppContext,
  options: ArchivePurgeOptions = {},
): Promise<ArchivePurgeResult> {
  const now = options.now ?? Date.now();
  const retentionMs = options.retentionMs ?? ARCHIVE_RETENTION_MS;
  const cutoff = now - retentionMs;

  const expired = ctx.store.threads.filter(
    t =>
      typeof t.archivedAt === 'number' &&
      t.archivedAt <= cutoff &&
      !ctx.bots.ofThread(t.id) &&
      ctx.threads.status(t.id) === 'idle',
  );

  if (expired.length === 0) {
    return {deletedThreads: [], removedWorktrees: []};
  }

  const candidateWorktrees = new Map<
    string,
    {projectId: string; worktreeId: string}
  >();

  const deletedThreads: string[] = [];

  for (const meta of expired) {
    // Re-check in case an earlier iteration removed a hidden reviewer thread or the thread was unarchived.
    const current = ctx.store.thread(meta.id);

    if (
      !current ||
      typeof current.archivedAt !== 'number' ||
      current.archivedAt > cutoff ||
      ctx.bots.ofThread(meta.id) ||
      ctx.threads.status(meta.id) !== 'idle'
    ) {
      continue;
    }

    if (current.worktreeId) {
      candidateWorktrees.set(`${current.projectId}:${current.worktreeId}`, {
        projectId: current.projectId,
        worktreeId: current.worktreeId,
      });
    }

    ctx.agentReviews.removeReviewers(meta.id);
    ctx.threads.discard(meta.id);
    ctx.queue.clear(meta.id);
    await ctx.store.deleteThread(meta.id);
    deletedThreads.push(meta.id);

    if (ctx.storage.blobs) {
      await deleteThreadBlobs(ctx.storage.blobs, meta.id).catch(err => {
        console.warn(`Couldn't delete cloud blobs for thread ${meta.id}:`, err);
      });
    }

    if (current.placement === 'cloud') {
      await ctx.cloud.destroy(meta.id, current.cloudBoxId).catch(err => {
        console.warn(`Couldn't destroy cloud box for thread ${meta.id}:`, err);
      });
    }
  }

  const removedWorktrees: string[] = [];

  for (const {projectId, worktreeId} of candidateWorktrees.values()) {
    const project = ctx.store.project(projectId);
    const worktree = project?.worktrees?.find(w => w.id === worktreeId);
    if (!worktree) continue;

    // Never remove a worktree that still has a live/non-expired thread or an active unsent draft.
    if (ctx.store.draftWorktreeId === worktreeId) continue;

    const stillUsed = ctx.store.threads.some(
      t => t.projectId === projectId && t.worktreeId === worktreeId,
    );

    if (stillUsed) continue;

    try {
      if (options.removeWorktree) {
        await options.removeWorktree(projectId, worktreeId);
      } else {
        forceRemoveLocalWorktreeFallback(ctx, projectId, worktreeId);
      }

      removedWorktrees.push(worktreeId);
    } catch (err) {
      console.warn(
        `Couldn't cleanly remove worktree ${worktreeId}; falling back to direct cleanup:`,
        err,
      );

      try {
        forceRemoveLocalWorktreeFallback(ctx, projectId, worktreeId);
        removedWorktrees.push(worktreeId);
      } catch (fallbackErr) {
        console.warn(
          `Couldn't remove orphaned worktree ${worktreeId}:`,
          fallbackErr,
        );
      }
    }
  }

  if (deletedThreads.length > 0) {
    await pruneThreadDrafts(ctx.storage.documents, deletedThreads).catch(
      err => {
        console.warn(`Couldn't prune deleted thread drafts:`, err);
      },
    );

    await ctx.store.flush();
    ctx.broadcastWorkspace();
    await ctx.storage.compact?.();
  }

  return {deletedThreads, removedWorktrees};
}

/** Runs `purgeExpiredArchivedThreads` shortly after startup and periodically thereafter. */
export class ArchivePurger {
  private startupTimer: ReturnType<typeof setTimeout> | null = null;
  private intervalTimer: ReturnType<typeof setInterval> | null = null;
  private inFlight: Promise<ArchivePurgeResult> | null = null;
  private stopped = false;

  constructor(
    private readonly ctx: AppContext,
    private readonly options: {
      startupDelayMs?: number;
      intervalMs?: number;
      retentionMs?: number;
      removeWorktree?: (
        projectId: string,
        worktreeId: string,
      ) => unknown | Promise<unknown>;
    } = {},
  ) {}

  start(): void {
    if (this.stopped || this.startupTimer || this.intervalTimer) return;
    const delay = this.options.startupDelayMs ?? PURGE_STARTUP_DELAY_MS;
    const interval = this.options.intervalMs ?? PURGE_INTERVAL_MS;

    this.startupTimer = setTimeout(() => {
      this.startupTimer = null;
      if (this.stopped) return;
      void this.runOnce();
      this.intervalTimer = setInterval(() => {
        if (!this.stopped) void this.runOnce();
      }, interval);

      this.intervalTimer.unref?.();
    }, delay);

    this.startupTimer.unref?.();
  }

  runOnce(): Promise<ArchivePurgeResult> {
    if (this.stopped)
      return Promise.resolve({deletedThreads: [], removedWorktrees: []});
    if (this.inFlight) return this.inFlight;

    const p = purgeExpiredArchivedThreads(this.ctx, {
      retentionMs: this.options.retentionMs,
      removeWorktree: this.options.removeWorktree,
    })
      .then(result => {
        if (result.deletedThreads.length > 0) {
          console.info(
            `Purged ${result.deletedThreads.length} archived thread(s)` +
              (result.removedWorktrees.length > 0
                ? ` and ${result.removedWorktrees.length} orphaned worktree(s).`
                : '.'),
          );
        }

        return result;
      })
      .catch(err => {
        console.warn('Archived thread purge failed:', err);

        return {deletedThreads: [], removedWorktrees: []};
      })
      .finally(() => {
        if (this.inFlight === p) this.inFlight = null;
      });

    this.inFlight = p;

    return p;
  }

  stop(): void {
    this.stopped = true;
    if (this.startupTimer) clearTimeout(this.startupTimer);
    if (this.intervalTimer) clearInterval(this.intervalTimer);
    this.startupTimer = null;
    this.intervalTimer = null;
  }
}
