import {randomUUID} from 'node:crypto';
import {existsSync, readdirSync, rmSync} from 'node:fs';
import {join} from 'node:path';

import type {Attachment, CoreEvent, TurnStatus} from '@n8n-loop/protocol';
import {
  answerSummary,
  type Automation,
  type AutomationFileInput,
  type AutomationInput,
  type AutomationOutcome,
  type AutomationRun,
  type AutomationsView,
  nextRunAt,
  runDigest,
  STILL_GOING,
} from '@n8n-loop/protocol/host-api/automations';

import {writeFileAtomic} from '../stores/durable-file';
import {readJsonFile} from '../stores/json-file';

/** How often the scheduler looks for automations that are due. */
const TICK_MS = 30_000;
/** Run records kept, newest first; older ones are dropped (their threads stay). */
const KEEP_RUNS = 500;

interface AutomationsFile {
  automations: Automation[];
  runs: AutomationRun[];
}

/**
 * Automations and their runs, in `automations.json` in the data folder. Read from disk on every call, so a second copy
 * of the app on the same folder (a dev build beside the stable one) sees what this one wrote. A file that can't be read
 * is treated as empty and left alone until the user saves an automation, so a bad write elsewhere doesn't lose them.
 */
export class AutomationStore {
  readonly file: string;
  private unreadable = false;

  constructor(dataDir: string) {
    this.file = join(dataDir, 'automations.json');
  }

  read(): AutomationsFile {
    let unreadable = false;
    const data = readJsonFile<Partial<AutomationsFile>>(
      this.file,
      {},
      {
        parse: raw => {
          if (!raw || typeof raw !== 'object')
            throw new Error('Not an object.');

          return raw as Partial<AutomationsFile>;
        },
        onError: err => {
          if (!this.unreadable)
            console.warn('[automations] unreadable file:', err);
          unreadable = true;
        },
      },
    );

    this.unreadable = unreadable;

    return {automations: data.automations ?? [], runs: data.runs ?? []};
  }

  /** Saves the file; `byUser` overwrites one that couldn't be read, the scheduler never does. */
  write(data: AutomationsFile, byUser = false): boolean {
    if (this.unreadable && !byUser) return false;
    writeFileAtomic(
      this.file,
      JSON.stringify(
        {automations: data.automations, runs: data.runs.slice(0, KEEP_RUNS)},
        null,
        2,
      ),
    );

    this.unreadable = false;

    return true;
  }

  /** Reads, lets `change` edit the data, and saves it; returns what `change` returned. */
  update<T>(change: (data: AutomationsFile) => T, byUser = false): T {
    const data = this.read();
    const result = change(data);
    this.write(data, byUser);

    return result;
  }
}

/** What the scheduler needs from the rest of the host. */
export interface AutomationsDeps {
  dataDir: string;
  /** Whether the project is still there. */
  projectExists(projectId: string): boolean;
  /**
   * Makes the run's thread and starts its turn; returns the thread's id. Throws, saying why, when it can't (no model, no
   * key), before any thread is made.
   */
  startRun(automation: Automation): string;
  /** Whether a thread has a turn running or waiting on the user. */
  busy(threadId: string): boolean;
  /** Whether the thread still exists. */
  threadExists(threadId: string): boolean;
  /** A thread's events, from memory or disk. */
  events(threadId: string): readonly CoreEvent[];
  /** The automation a thread was started by, if any. */
  automationOf(threadId: string): string | undefined;
  /** Marks a thread unread unless the user is looking at it. */
  markUnread(threadId: string): void;
  /** Copies a new file into `dir`; throws, saying why, when it can't (too big, gone). */
  saveFile?(
    dir: string,
    input: Exclude<AutomationFileInput, {id: string}>,
  ): Attachment;
  /** Shows a system notification, when the app isn't in front; clicking it opens the thread. */
  notify(note: {title: string; body: string; threadId: string | null}): void;
  /** Tells clients the automations or their runs changed. */
  changed(): void;
  now?(): number;
}

const OUTCOME: Record<TurnStatus, AutomationOutcome> = {
  completed: 'done',
  failed: 'failed',
  'step-limit': 'failed',
  'context-full': 'failed',
  cancelled: 'stopped',
  interrupted: 'interrupted',
};

/**
 * Runs automations on their schedules. Every 30 s it starts the ones that are due, each in a new thread of its project.
 * One that came due while the app was closed runs once when it opens, then goes back to its schedule. A run that's due
 * while the automation's last run is still going is skipped. Each run's record is closed when its thread's turn ends.
 */
export class AutomationScheduler {
  readonly store: AutomationStore;
  private timer: NodeJS.Timeout | undefined;
  /** When this copy of the app started: runs due before it were missed while the app was closed. */
  private readonly bootAt: number;
  private ticking = false;

  constructor(private readonly deps: AutomationsDeps) {
    this.store = new AutomationStore(deps.dataDir);
    this.bootAt = this.now();
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  start(): void {
    this.closeOrphanedRuns();
    this.timer = setInterval(() => this.tick(), TICK_MS);
    this.timer.unref();
    // Soon after launch, not during it: catching up can wait a few seconds for the app to settle.
    setTimeout(() => this.tick(), 5_000).unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  view(): AutomationsView {
    const {automations, runs} = this.store.read();

    return {
      automations: automations.toSorted((a, b) => a.createdAt - b.createdAt),
      runs: runs.toSorted((a, b) => b.startedAt - a.startedAt),
    };
  }

  /** The folder an automation's files are kept in, by their ids. */
  filesDir(automationId: string): string {
    return join(this.deps.dataDir, 'automations', automationId);
  }

  save(id: string | null, input: AutomationInput): Automation {
    if (!this.deps.projectExists(input.projectId))
      throw new Error('Project not found.');
    const now = this.now();

    const saved = this.store.update(data => {
      const old = id ? data.automations.find(a => a.id === id) : undefined;
      if (id && !old) throw new Error('Automation not found.');
      const automationId = old?.id ?? randomUUID();
      const {attachments: files, ...rest} = input;

      const automation: Automation = {
        ...rest,
        attachments: files
          ? this.saveFiles(automationId, files, old?.attachments ?? [])
          : (old?.attachments ?? []),
        id: automationId,
        createdAt: old?.createdAt ?? now,
        updatedAt: now,
        nextRunAt: input.enabled ? nextRunAt(input.schedule, now) : null,
        lastRunAt: old?.lastRunAt ?? null,
      };

      data.automations = old
        ? data.automations.map(a => (a.id === old.id ? automation : a))
        : [...data.automations, automation];

      return automation;
    }, true);

    this.pruneFiles(saved);
    this.deps.changed();

    return saved;
  }

  /** The files the form kept, by id, and the new ones it added, copied into the automation's folder. */
  private saveFiles(
    automationId: string,
    files: AutomationFileInput[],
    had: Attachment[],
  ): Attachment[] {
    return files.flatMap(file => {
      if ('id' in file) return had.filter(a => a.id === file.id);
      if (!this.deps.saveFile)
        throw new Error("This host can't keep files with automations.");

      return [this.deps.saveFile(this.filesDir(automationId), file)];
    });
  }

  /** Removes files the automation no longer has. */
  private pruneFiles(automation: Automation): void {
    const dir = this.filesDir(automation.id);
    if (!existsSync(dir)) return;
    const keep = new Set(automation.attachments?.map(a => a.id));

    for (const name of readdirSync(dir))
      if (!keep.has(name)) rmSync(join(dir, name), {force: true});
  }

  /** Deletes the automation and its run records; the runs' threads stay. */
  delete(id: string): void {
    const existed = this.store.update(data => {
      const had = data.automations.some(a => a.id === id);
      data.automations = data.automations.filter(a => a.id !== id);
      data.runs = data.runs.filter(r => r.automationId !== id);

      return had;
    }, true);

    // Only a folder this store made: the id comes from the client.
    if (existed) rmSync(this.filesDir(id), {recursive: true, force: true});

    this.deps.changed();
  }

  /**
   * Runs it now, whatever its schedule. Resolves to the run's thread, or null when it couldn't start. While its last run
   * is still going it throws, unless `anyway`: then another run starts alongside it.
   */
  runNow(id: string, anyway = false): string | null {
    const automation = this.store.read().automations.find(a => a.id === id);
    if (!automation) throw new Error('Automation not found.');
    if (this.stillGoing(id) && !anyway) throw new Error(STILL_GOING);

    return this.launch(automation, {manual: true, caughtUp: false});
  }

  /** Starts every automation that's due; public so tests can drive the clock. */
  tick(): void {
    if (this.ticking) return;
    this.ticking = true;

    try {
      const now = this.now();

      for (const due of this.store
        .read()
        .automations.filter(
          a => a.enabled && a.nextRunAt !== null && a.nextRunAt <= now,
        )) {
        try {
          this.runDue(due.id, now);
        } catch (err) {
          console.error(`[automations] ${due.name} failed to run:`, err);
        }
      }
    } finally {
      this.ticking = false;
    }
  }

  private runDue(id: string, now: number): void {
    // Claim the run by moving the automation on before starting it, so another copy of the app reading the file next
    // sees it isn't due any more. A copy that got there first has already moved it.
    const claimed = this.store.update(data => {
      const a = data.automations.find(x => x.id === id);
      if (!a?.enabled || a.nextRunAt === null || a.nextRunAt > now) return;
      const missed = a.nextRunAt < this.bootAt;
      a.nextRunAt = nextRunAt(a.schedule, now);
      a.lastRunAt = now;

      return {automation: {...a}, missed};
    });

    if (!claimed) return;
    const {automation, missed} = claimed;

    if (this.stillGoing(id)) {
      this.record({
        automationId: id,
        threadId: null,
        startedAt: now,
        finishedAt: now,
        outcome: 'skipped',
        summary: null,
        error: 'The last run was still going.',
        manual: false,
        caughtUp: missed,
      });

      return;
    }

    this.launch(automation, {manual: false, caughtUp: missed});
  }

  private launch(
    automation: Automation,
    how: {manual: boolean; caughtUp: boolean},
  ): string | null {
    const startedAt = this.now();
    let threadId: string;

    try {
      if (!this.deps.projectExists(automation.projectId))
        throw new Error('Its project was removed.');
      threadId = this.deps.startRun(automation);
    } catch (err) {
      const error = (err as Error).message;
      this.record({
        automationId: automation.id,
        threadId: null,
        startedAt,
        finishedAt: startedAt,
        outcome: 'failed',
        summary: null,
        error,
        ...how,
      });

      if (automation.notify)
        this.deps.notify({
          title: automation.name,
          body: `Couldn't start: ${error}`,
          threadId: null,
        });

      return null;
    }

    this.record({
      automationId: automation.id,
      threadId,
      startedAt,
      finishedAt: null,
      outcome: null,
      summary: null,
      error: null,
      ...how,
    });

    if (how.manual)
      this.store.update(data => {
        const a = data.automations.find(x => x.id === automation.id);
        if (a) a.lastRunAt = startedAt;
      });

    return threadId;
  }

  private record(run: Omit<AutomationRun, 'id'>): void {
    this.store.update(data => {
      data.runs = [{id: randomUUID(), ...run}, ...data.runs];
    });

    this.deps.changed();
  }

  /** Whether the automation's latest run is still going, closing it first if its thread stopped without saying so. */
  private stillGoing(automationId: string): boolean {
    const open = this.store
      .read()
      .runs.filter(r => r.automationId === automationId && !r.finishedAt);

    let going = false;

    for (const run of open) {
      if (run.threadId && this.deps.busy(run.threadId)) going = true;
      else this.close(run.id, run.threadId);
    }

    return going;
  }

  /** Closes a run from its thread's latest turn: how it ended and the start of its answer. */
  private close(runId: string, threadId: string | null): void {
    const digest =
      threadId && this.deps.threadExists(threadId)
        ? runDigest(this.deps.events(threadId))
        : null;

    this.store.update(data => {
      const run = data.runs.find(r => r.id === runId);
      if (!run) return;
      run.finishedAt = this.now();
      run.outcome = digest?.status ? OUTCOME[digest.status] : 'interrupted';
      run.summary = digest ? answerSummary(digest.answer) : null;
      run.error = digest?.error ?? null;
    });
  }

  /** Runs left open by an app that quit while they ran. */
  private closeOrphanedRuns(): void {
    const open = this.store.read().runs.filter(r => !r.finishedAt);
    for (const run of open) this.close(run.id, run.threadId);
    if (open.length) this.deps.changed();
  }

  /**
   * Follows an automation's run threads: a turn ending updates the run's record (also for the user's later replies, so
   * the Inbox shows the latest answer), and a run waiting on the user tells them.
   */
  onThreadEvent(threadId: string, event: CoreEvent): void {
    if (event.type !== 'turn.finished' && event.type !== 'approval.request')
      return;
    const automationId = this.deps.automationOf(threadId);
    if (!automationId) return;
    const data = this.store.read();
    const automation = data.automations.find(a => a.id === automationId);
    const run = data.runs.find(r => r.threadId === threadId);
    if (!run) return;

    if (event.type === 'approval.request') {
      this.deps.markUnread(threadId);
      if (automation?.notify)
        this.deps.notify({
          title: automation.name,
          body: 'Needs you: a step is waiting for your approval.',
          threadId,
        });

      return;
    }

    this.close(run.id, threadId);
    this.deps.changed();
    if (!automation?.notify || event.status === 'cancelled') return;
    const closed = this.store.read().runs.find(r => r.id === run.id);

    this.deps.notify({
      title: automation.name,
      body:
        event.status === 'completed'
          ? (closed?.summary ?? 'Finished.')
          : `Failed: ${event.error ?? 'the run stopped before it finished.'}`,
      threadId,
    });
  }
}
