import {randomUUID} from 'node:crypto';

import type {
  GitJob,
  GitJobOutcome,
  Placement,
  WorktreeResult,
} from '@n8n-loop/protocol/host-api/types';

/** A checkout git changes run in: a worktree, or a machine's main checkout (`worktreeId` null). */
export interface GitPlace {
  projectId: string;
  worktreeId: string | null;
  placement: Placement;
}

export interface GitQueueDeps {
  /** The place's threads that are mid-turn (or waiting on the user), which a job waits for. */
  busy(place: GitPlace): string[];
  /** Where a thread works. */
  placeOf(threadId: string): GitPlace | undefined;
  /** Stops a thread's running turn. */
  cancel(threadId: string): void;
  /** The queue changed: a job was added, started, removed or finished. */
  onChanged(): void;
  onFinished(outcome: GitJobOutcome): void;
  /** A place's last job finished: messages its threads held back can go out. */
  onReleased(place: GitPlace): void;
}

interface Entry {
  job: GitJob;
  run: () => Promise<WorktreeResult>;
}

const placeOf = ({projectId, worktreeId, placement}: GitPlace): GitPlace => ({
  projectId,
  worktreeId,
  placement,
});

const samePlace = (a: GitPlace, b: GitPlace) =>
  a.projectId === b.projectId &&
  a.worktreeId === b.worktreeId &&
  (a.worktreeId !== null || a.placement === b.placement);

/**
 * Git changes asked for while threads in their place were working. A job waits until every thread in its place has
 * finished its turn, so no files change under an agent, then runs; jobs in one place run in the order they were asked
 * for. Meanwhile the place's threads hold any new message until the last job is done.
 */
export class GitQueue {
  private entries: Entry[] = [];

  constructor(private readonly deps: GitQueueDeps) {}

  list(): GitJob[] {
    return this.entries.map(e => ({...e.job}));
  }

  /** Whether the thread's place has a git job waiting or running, so its messages wait. */
  holds(threadId: string): boolean {
    const place = this.deps.placeOf(threadId);

    return !!place && this.entries.some(e => samePlace(e.job, place));
  }

  /** Whether the place has a job waiting or running, so another change there joins the line rather than running now. */
  pending(place: GitPlace): boolean {
    return this.entries.some(e => samePlace(e.job, place));
  }

  /** Queues a git change for its place; it runs once the place's threads have all finished. */
  add(
    job: Omit<GitJob, 'id' | 'running'>,
    run: () => Promise<WorktreeResult>,
  ): GitJob {
    const entry: Entry = {job: {...job, id: randomUUID(), running: false}, run};
    this.entries.push(entry);
    this.deps.onChanged();
    // The place may have gone quiet between the caller's check and now.
    this.check();

    return {...entry.job};
  }

  /** Takes a waiting job off the queue; one already running carries on. */
  remove(id: string): void {
    const entry = this.entries.find(e => e.job.id === id);
    if (!entry || entry.job.running) return;
    this.entries = this.entries.filter(e => e !== entry);
    this.deps.onChanged();
    if (!this.pending(entry.job)) this.deps.onReleased(placeOf(entry.job));
    else this.check();
  }

  /** Stops every turn the job waits for, so it runs as soon as they have wound down. */
  runNow(id: string): void {
    const entry = this.entries.find(e => e.job.id === id);
    if (!entry || entry.job.running) return;
    for (const threadId of this.deps.busy(entry.job))
      this.deps.cancel(threadId);
  }

  /** Starts the first job of each place whose threads have all gone quiet. Call when a thread's status changes. */
  check(): void {
    const seen: GitPlace[] = [];

    for (const entry of this.entries) {
      if (seen.some(p => samePlace(p, entry.job))) continue;
      seen.push(entry.job);
      if (entry.job.running || this.deps.busy(entry.job).length > 0) continue;
      void this.start(entry);
    }
  }

  private async start(entry: Entry): Promise<void> {
    entry.job.running = true;
    this.deps.onChanged();
    let result: WorktreeResult | null = null;
    let error: string | null = null;

    try {
      result = await entry.run();
    } catch (err) {
      error = (err as Error).message;
    }

    this.entries = this.entries.filter(e => e !== entry);
    this.deps.onFinished({job: {...entry.job, running: false}, result, error});
    this.deps.onChanged();

    if (this.pending(entry.job)) this.check();
    else this.deps.onReleased(placeOf(entry.job));
  }
}
