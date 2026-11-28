import {z} from 'zod';

import {documentStorage} from '../data/file-documents';
import {JsonDoc} from '../data/json-doc';
import type {DocumentStorage} from '../data/storage';
import {WATCH_LIMITS} from './limits';
import {normalize} from './text';
import type {LedgerView, WatchDecision, WatchSource} from './types';

/**
 * Everything the watch remembers between runs, in one place: budgets, what the user rejected, how each source's
 * suggestions fared, which proposals are its own, and what its model calls used. Kept in memory and written through
 * on every change, so guards read a consistent view. The audit log of decisions is a separate append-only file.
 */

// Adding a source keeps old state files valid; removing one would need a new version.
const SOURCES = [
  'agent',
  'observer',
  'idle-review',
  'redirection',
  'fail-pass',
] as const;

/** Answers, worth less the longer ago they came (see `feedbackHalfLifeMs`); `at` is when they were last brought up to date. */
const Tally = z.object({
  approved: z.number().min(0),
  rejected: z.number().min(0),
  at: z.number().min(0).default(0),
});

type Tally = z.infer<typeof Tally>;

const State = z.object({
  version: z.literal(1),
  /** Normalised texts the user rejected; never proposed again. */
  tombstones: z.array(z.string()),
  feedback: z.partialRecord(z.enum(SOURCES), Tally),
  /** Proposals the watch made and is waiting to hear about. */
  open: z.record(
    z.string(),
    z.object({source: z.enum(SOURCES), text: z.string()}),
  ),
  /**
   * Entries the watch saved without asking, by id, still to be judged: removed by the user soon after counts against
   * their source, still there after `judgeSavedMs` counts for it.
   */
  saved: z
    .record(z.string(), z.object({source: z.enum(SOURCES), at: z.number()}))
    .default({}),
  /** Background candidates let through on `day`, overall and per thread. */
  day: z.string(),
  dayCount: z.number().int().min(0),
  threads: z.record(z.string(), z.number().int().min(0)),
  /** The agent's own writes on `day`; counted apart, so background suggestions never use the agent's share. */
  agentDayCount: z.number().int().min(0).default(0),
  usage: z.object({
    inputTokens: z.number().min(0),
    outputTokens: z.number().min(0),
    calls: z.number().int().min(0),
  }),
});

type State = z.infer<typeof State>;

const empty = (day: string): State => ({
  version: 1,
  tombstones: [],
  feedback: {},
  open: {},
  saved: {},
  day,
  dayCount: 0,
  threads: {},
  agentDayCount: 0,
  usage: {inputTokens: 0, outputTokens: 0, calls: 0},
});

/** The watch's state, and its log of decisions. */
const WATCH = 'memory/watch.json';
const AUDIT = 'memory/watch-audit.jsonl';

export class Ledger implements LedgerView {
  private readonly store: DocumentStorage;
  private readonly doc: JsonDoc<State>;
  private state: State;
  private auditLines = 0;
  private pendingWrite: Promise<void> = Promise.resolve();

  private constructor(
    /** The data folder, or the storage to keep the watch's state in. */
    where: string | DocumentStorage,
    private readonly now: () => number,
  ) {
    this.store = documentStorage(where);
    this.doc = new JsonDoc<State>(
      this.store.documents,
      WATCH,
      () => empty(this.today()),
      {
        parse: raw => State.parse(raw),
        onError: error => {
          console.warn('[memory-watch] state unreadable, set aside:', error);
          void this.store.documents.setAside(WATCH, String(error));
        },
      },
    );

    this.state = empty(this.today());
  }

  static async open(
    where: string | DocumentStorage,
    now: () => number,
  ): Promise<Ledger> {
    const ledger = new Ledger(where, now);
    ledger.state = await ledger.doc.read();
    ledger.auditLines = await ledger.compactAudit();

    return ledger;
  }

  async flush(): Promise<void> {
    await this.pendingWrite;
  }

  private today(): string {
    return new Date(this.now()).toISOString().slice(0, 10);
  }

  /**
   * The saved state. A file that doesn't validate is set aside rather than overwritten, so what it held (rejections
   * above all) can be recovered by hand, and the watch starts from a clean state instead of guessing.
   */

  private save(): void {
    this.state.tombstones = this.state.tombstones.slice(
      -WATCH_LIMITS.keepTombstones,
    );

    const snapshot = structuredClone(this.state);
    this.pendingWrite = this.pendingWrite
      .then(() => this.doc.write(snapshot))
      .catch(error => {
        console.warn('[memory-watch] state not saved:', error);
      });
  }

  /** Keeps the audit log to its last `keepDecisions` lines; returns how many it holds. */
  private async compactAudit(): Promise<number> {
    const lines = await this.store.logs.read<WatchDecision>(AUDIT);
    if (lines.length <= WATCH_LIMITS.keepDecisions * 2) return lines.length;
    const kept = lines.slice(-WATCH_LIMITS.keepDecisions);
    await this.store.logs.replace(AUDIT, kept);

    return kept.length;
  }

  /** Starts a new day's budget when the date has changed. */
  private roll(): void {
    const day = this.today();
    if (this.state.day === day) return;
    this.state.day = day;
    this.state.dayCount = 0;
    this.state.agentDayCount = 0;
    // A thread's share is a day's too: a long-running thread keeps learning, a little each day.
    this.state.threads = {};

    // What the user kept long enough was worth saving.
    const now = this.now();

    for (const [id, s] of Object.entries(this.state.saved))
      if (now - s.at >= WATCH_LIMITS.judgeSavedMs) {
        delete this.state.saved[id];
        this.count(s.source, true);
      }
  }

  /** A source's answers as they count now: each half-life halves them. */
  private faded(t: Tally | undefined): Tally {
    const now = this.now();
    if (!t) return {approved: 0, rejected: 0, at: now};
    // In whole days, so answers given today count in full.
    const days = Math.floor(Math.max(0, now - t.at) / 86_400_000);
    if (!t.at || !days) return {...t, at: t.at || now};
    const k = 0.5 ** ((days * 86_400_000) / WATCH_LIMITS.feedbackHalfLifeMs);

    return {
      approved: t.approved * k,
      rejected: t.rejected * k,
      at: t.at + days * 86_400_000,
    };
  }

  private count(source: WatchSource, approved: boolean): void {
    const t = this.faded(this.state.feedback[source]);
    if (approved) t.approved++;
    else t.rejected++;
    this.state.feedback[source] = t;
  }

  // LedgerView

  threadCount(threadId: string): number {
    this.roll();

    return this.state.threads[threadId] ?? 0;
  }

  dayCount(): number {
    this.roll();

    return this.state.dayCount;
  }

  agentDayCount(): number {
    this.roll();

    return this.state.agentDayCount;
  }

  feedback(source: WatchSource): {approved: number; rejected: number} {
    const {approved, rejected} = this.faded(this.state.feedback[source]);

    return {approved, rejected};
  }

  rejected(text: string): boolean {
    return this.state.tombstones.includes(normalize(text));
  }

  // Writes

  audit(decision: WatchDecision): void {
    this.pendingWrite = this.pendingWrite
      .then(async () => {
        await this.store.logs.append(AUDIT, [decision]);
        if (++this.auditLines > WATCH_LIMITS.keepDecisions * 2)
          this.auditLines = await this.compactAudit();
      })
      .catch(error => {
        console.warn('[memory-watch] audit not saved:', error);
      });
  }

  /**
   * A candidate reached the store: the agent's count against its own day; the rest against the thread's and the
   * day's. A proposal waits for the user's answer; an entry saved without asking is judged by whether the user keeps
   * it. The user's own words don't use the background budget.
   */
  admitted(
    threadId: string,
    made: {proposalId: string} | {entryId: string},
    source: WatchSource,
    text: string,
    fromUser = false,
  ): void {
    this.roll();

    if (source === 'agent') this.state.agentDayCount++;
    else if (!fromUser) {
      this.state.threads[threadId] = this.threadCount(threadId) + 1;
      this.state.dayCount++;
    }

    if ('proposalId' in made) this.state.open[made.proposalId] = {source, text};
    else this.state.saved[made.entryId] = {source, at: this.now()};
    this.save();
  }

  /**
   * The user removed or undid an entry. One the watch saved without asking counts against its source, the same as
   * rejecting its card would. Returns whether it was one.
   */
  removed(entryId: string): boolean {
    const s = this.state.saved[entryId];
    if (!s) return false;
    delete this.state.saved[entryId];
    this.count(s.source, false);
    this.save();

    return true;
  }

  /** Forgets proposals that were settled some other way (expired, replaced, answered while the app was closed). */
  reconcile(pendingIds: ReadonlySet<string>): void {
    const stale = Object.keys(this.state.open).filter(
      id => !pendingIds.has(id),
    );

    if (!stale.length) return;
    for (const id of stale) delete this.state.open[id];
    this.save();
  }

  /** The user answered one of the watch's proposals. Returns false when it wasn't the watch's. */
  answered(proposalId: string, approved: boolean): boolean {
    const open = this.state.open[proposalId];
    if (!open) return false;
    delete this.state.open[proposalId];
    this.count(open.source, approved);
    if (!approved) this.state.tombstones.push(normalize(open.text));

    this.save();

    return true;
  }

  /** Texts never to suggest again: what the user removed from memory themselves, or rejected in an earlier copy. */
  reject(texts: readonly string[]): void {
    const known = new Set(this.state.tombstones);
    const fresh = texts.map(normalize).filter(t => t && !known.has(t));
    if (!fresh.length) return;
    this.state.tombstones.push(...new Set(fresh));
    this.save();
  }

  used(usage: {inputTokens: number; outputTokens: number}): void {
    this.state.usage.inputTokens += usage.inputTokens;
    this.state.usage.outputTokens += usage.outputTokens;
    this.state.usage.calls++;
    this.save();
  }

  async decisions(): Promise<WatchDecision[]> {
    await this.pendingWrite;

    return this.store.logs.read<WatchDecision>(AUDIT);
  }

  usage(): State['usage'] {
    return {...this.state.usage};
  }
}
