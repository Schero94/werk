import {
  admissibleDurable,
  classifyCandidates,
  type DurableCandidate,
  type MemoryLabel,
  reviewThread,
} from '@n8n-loop/core';
import {
  type CoreEvent,
  type MemoryEntry,
  type MemoryProposalInput,
  type MemoryScope,
  isOutsideSource,
  memoryDetailsText,
} from '@n8n-loop/protocol';

import {DETECTORS} from './detectors';
import {POST_GUARDS, PRE_GUARDS} from './guards';
import {Ledger} from './ledger';
import {WATCH_LIMITS} from './limits';
import {plan} from './policy';
import {collapse} from './text';
import {toolSource} from './transcript';
import type {
  Guard,
  GuardContext,
  MemoryWatchDeps,
  ReviewRequest,
  WatchCandidate,
  WatchDecision,
} from './types';

export {DETECTORS} from './detectors';
export {GUARDS} from './guards';
export {WATCH_LIMITS} from './limits';
export type * from './types';

/**
 * Memory watch: the one gate background memory writes go through.
 *
 *   agent's memory tool ──▶ ┐
 *   detectors ──candidates──▶ ┐
 *   detectors ──review──▶ review model ──▶ ├─▶ pre guards ─▶ classifier ─▶ pre + post guards ─▶ policy ─▶ store
 *   Observer ──candidates──▶ ┘                                                                   │
 *                                                          ledger (budgets, rejections, feedback, audit) ◀┘
 *
 * Detectors (./detectors) turn thread events into candidates or review requests. Guards (./guards) are independent
 * checks run in order; the first that fails drops the candidate. The classifier labels survivors in one model call
 * per thread; without it, nothing is saved without the user. The policy (./policy) holds the invariants no rule can
 * lift. The ledger (./ledger) owns all persisted state. In `shadow` mode every step runs but nothing is written to
 * memory. The agent's memory tool goes through it too (see `fromAgent`); dreaming keeps its own path.
 */

/** What the watch did with one of the agent's writes, told back to the agent. */
export interface AgentWriteOutcome {
  action: WatchDecision['action'];
  why: string;
}

/** What a cleanup pass found and proposed. */
export interface CleanupReport {
  checked: number;
  proposed: number;
  /** Entries it couldn't judge, e.g. when no model could be called. */
  skipped: number;
}

interface ThreadState {
  transcript: string[];
  /** The transcript's length in characters, kept as lines come and go. */
  size: number;
  assistant: string;
  detectors: Map<string, unknown>;
  requests: ReviewRequest[];
  timer?: NodeJS.Timeout;
  /** The current turn, from 1. */
  turn?: number;
  /** Where each running tool call reads from, by call id. */
  calls?: Map<string, string>;
}

/** How many threads' watch state is held; the least recently active idle ones beyond it are dropped. */
const KEEP_THREADS = 30;

export class MemoryWatch {
  private readonly ledger: Ledger;
  private readonly threads = new Map<string, ThreadState>();
  private queue: Promise<unknown> = Promise.resolve();
  private stopped = false;

  constructor(private readonly deps: MemoryWatchDeps) {
    this.ledger = new Ledger(deps.dataDir, () => this.now());
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }

  /** The audit log, oldest first. */
  decisions(): WatchDecision[] {
    return this.ledger.decisions();
  }

  /** What the watch's model calls have used. */
  usage(): {inputTokens: number; outputTokens: number; calls: number} {
    return this.ledger.usage();
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.threads.values()) clearTimeout(t.timer);
    this.threads.clear();
  }

  /** Waits for everything submitted so far; for tests and shutdown. */
  idle(): Promise<unknown> {
    return this.queue;
  }

  /** The user answered a card: learn from it if it was the watch's. Rejected text is never suggested again. */
  feedback(proposalId: string, approved: boolean): void {
    this.ledger.answered(proposalId, approved);
  }

  // Sources

  /**
   * The agent asked to remember or change an entry: the same checks as any other source, decided now so the agent
   * hears what happened. Undefined when the watch is off or in shadow mode, and the tool should write as it always did.
   */
  async fromAgent(
    c: Omit<WatchCandidate, 'source'>,
  ): Promise<AgentWriteOutcome | undefined> {
    const mode = this.deps.mode();
    if (mode === 'off' || this.stopped) return undefined;
    const [d] = await this.submit([{...c, source: 'agent'}]);
    if (mode === 'shadow') return undefined;
    if (!d) return {action: 'dropped', why: 'Memory watch could not check it.'};

    return {action: d.action, why: d.why};
  }

  /** The Observer's durable facts, found while it condensed a thread. */
  observed(
    projectId: string,
    threadId: string,
    candidates: readonly DurableCandidate[],
  ): void {
    void this.submit(
      candidates.filter(admissibleDurable).map(c => ({
        ...fromDurable(c, 'Noticed while condensing the thread.'),
        source: 'observer',
        projectId,
        threadId,
      })),
    );
  }

  private thread(threadId: string): ThreadState {
    let t = this.threads.get(threadId);

    if (t) {
      // Map order is recency order: move it to the end.
      this.threads.delete(threadId);
      this.threads.set(threadId, t);
    } else {
      t = {
        transcript: [],
        size: 0,
        assistant: '',
        detectors: new Map(DETECTORS.map(d => [d.name, d.init()])),
        requests: [],
      };

      this.threads.set(threadId, t);
      this.evict();
    }

    return t;
  }

  /** Drops the least recently active threads beyond `KEEP_THREADS`, keeping any with a review still to run. */
  private evict(): void {
    let excess = this.threads.size - KEEP_THREADS;

    for (const [id, t] of this.threads) {
      if (excess <= 0) break;
      if (t.requests.length || t.calls?.size) continue;
      clearTimeout(t.timer);
      this.threads.delete(id);
      excess--;
    }
  }

  /** Every event of a thread: keeps its transcript, runs the detectors and schedules reviews. */
  onEvent(threadId: string, event: CoreEvent): void {
    if (this.stopped || this.deps.mode() === 'off') return;
    const t = this.thread(threadId);
    this.record(t, event);

    for (const d of DETECTORS) {
      const out = d.onEvent(event, t.detectors.get(d.name));
      if (!out) continue;

      if (out.kind === 'review') t.requests.push(out.request);
      else {
        const projectId = this.deps.projectOf(threadId);
        if (projectId)
          void this.submit(
            out.candidates.map(c => ({...c, projectId, threadId})),
          );
      }
    }

    // A review waits for the thread to go quiet: the user coming back cancels it until the turn ends.
    if (event.type === 'turn.started' || event.type === 'turn.steered')
      clearTimeout(t.timer);
    if (event.type === 'turn.finished') this.schedule(threadId, t);
  }

  private record(t: ThreadState, event: CoreEvent): void {
    switch (event.type) {
      case 'turn.started':
        t.turn = (t.turn ?? 0) + 1;
        this.push(t, `[turn ${t.turn}] User: ${event.text.trim()}`);
        break;
      case 'turn.steered':
        this.push(
          t,
          `[turn ${t.turn ?? 1}] User (redirected): ${event.text.trim()}`,
        );

        break;
      case 'assistant.delta':
        t.assistant = (t.assistant + event.text).slice(-2000);
        break;
      case 'tool.started':
        (t.calls ??= new Map()).set(
          event.callId,
          toolSource(event.tool, event.input) ?? event.tool,
        );

        break;

      case 'tool.finished': {
        const from = t.calls?.get(event.callId);
        t.calls?.delete(event.callId);
        const body = (event.output ?? event.summary).replace(/\s+/g, ' ');
        this.push(
          t,
          `Tool${from ? ` [from ${from}]` : ''}${event.ok ? '' : ' (failed)'}: ${body.slice(0, 600)}`,
        );

        break;
      }

      case 'turn.finished':
        if (t.assistant) this.push(t, `Agent: ${t.assistant}`);
        t.assistant = '';
        break;
    }
  }

  private push(t: ThreadState, line: string): void {
    t.transcript.push(line);
    t.size += line.length;
    while (t.size > WATCH_LIMITS.transcriptChars && t.transcript.length > 1)
      t.size -= t.transcript.shift()!.length;
  }

  private schedule(threadId: string, t: ThreadState): void {
    clearTimeout(t.timer);
    if (!t.requests.length) return;
    const delay = Math.min(...t.requests.map(r => r.delayMs));
    t.timer = setTimeout(() => void this.reviewThread(threadId), delay);
    t.timer.unref?.();
  }

  /** One model call over the thread, focused on any redirections; its suggestions go through the guardrails. */
  async reviewThread(threadId: string): Promise<void> {
    const t = this.threads.get(threadId);
    const projectId = this.deps.projectOf(threadId);
    if (
      !t ||
      !projectId ||
      this.stopped ||
      !t.transcript.length ||
      !t.requests.length
    )
      return;
    if (this.deps.mode() === 'off' || !this.deps.memoryOn(projectId)) return;
    const model = this.deps.model(projectId, threadId);
    if (!model) return;

    const requests = t.requests;
    t.requests = [];
    for (const d of DETECTORS) d.reviewed?.(t.detectors.get(d.name));
    const redirections = requests.flatMap(r =>
      r.source === 'redirection' && r.note ? [r.note] : [],
    );

    const source = redirections.length ? 'redirection' : 'idle-review';

    try {
      const existing = await this.memoryFor(projectId);
      const turn = t.turn;
      const result = await (this.deps.review ?? reviewThread)({
        model,
        memory: existing.map(e => `- ${e.text}`).join('\n') || '(empty)',
        transcript: t.transcript.join('\n'),
        redirections,
      });

      this.ledger.used(result.usage);

      await this.submit(
        result.candidates.filter(admissibleDurable).map(c => {
          const base = fromDurable(
            c,
            source === 'redirection'
              ? 'The user redirected the agent.'
              : 'Found when looking back over the thread.',
          );

          return {
            ...base,
            source,
            projectId,
            threadId,
            ...(turn && {turn}),
            // A redirection is the user's doing, even when the fact wasn't read anywhere.
            ...(source === 'redirection' && !base.from && {from: 'user'}),
          };
        }),
      );
    } catch (error) {
      console.warn('[memory-watch] review failed:', error);
    }
  }

  private scopesFor(projectId: string): MemoryScope[] {
    const s = this.deps.scopes(projectId);

    return [{kind: 'user'}, s.project, ...s.alsoRead];
  }

  private projectName(projectId: string): string {
    const s = this.deps.scopes(projectId).project;

    return s.kind === 'repo' ? s.remote : `project ${projectId}`;
  }

  private memoryFor(projectId: string) {
    return this.deps.memory.find({
      scopes: this.scopesFor(projectId),
      limit: WATCH_LIMITS.memoryForModel,
    });
  }

  // The gate

  /** Runs candidates through the gate one batch at a time, so budgets and dedup see each other's results. */
  submit(candidates: readonly WatchCandidate[]): Promise<WatchDecision[]> {
    const run = this.queue.then(() => this.gate(candidates));
    this.queue = run.catch(() => undefined);

    return run;
  }

  private async context(
    c: WatchCandidate,
    label?: MemoryLabel,
  ): Promise<GuardContext> {
    // The system it's about too, so a fact already in its shared memory isn't saved again.
    const name = label?.about === 'system' ? label.system : c.system;
    const system: MemoryScope[] = name ? [{kind: 'system', name}] : [];
    const [entries, pending] = await Promise.all([
      this.deps.memory.find({
        scopes: [...this.scopesFor(c.projectId), ...system],
        all: true,
        limit: 500,
      }),
      // Only this project's: another project's queue, or the user's own memory waiting, shouldn't stop saves here.
      this.deps.memory.proposals([...this.scopesFor(c.projectId), ...system]),
    ]);

    return {
      candidate: c,
      text: collapse(c.text),
      mode: this.deps.mode(),
      memoryOn: this.deps.memoryOn(c.projectId),
      entries,
      pending,
      ledger: this.ledger,
      secrets: this.deps.secrets(),
      ...(label && {label}),
    };
  }

  private async gate(
    candidates: readonly WatchCandidate[],
  ): Promise<WatchDecision[]> {
    const out = Array.from<WatchDecision | undefined>({
      length: candidates.length,
    });

    // 1. Deterministic guards, so nothing they'd drop costs a model call.
    const survivors: number[] = [];

    for (const [i, c] of candidates.entries()) {
      try {
        const ctx = await this.context(c);
        const failed = runGuards(PRE_GUARDS, ctx);
        if (failed)
          out[i] = this.decide(ctx, 'dropped', failed.guard, failed.why);
        else survivors.push(i);
      } catch (error) {
        console.warn('[memory-watch] could not check a candidate:', error);
      }
    }

    // 2. Labels for what's left: one call per thread.
    const labels = await this.label(survivors.map(i => candidates[i]!));

    // 3. Everything again on a fresh view, since earlier candidates in the batch may have changed it, then policy.
    for (const [k, i] of survivors.entries()) {
      try {
        out[i] = await this.commit(candidates[i]!, labels[k]);
      } catch (error) {
        // Memory is a side effect: never let it break a thread.
        console.warn('[memory-watch] could not decide:', error);
      }
    }

    return out.filter((d): d is WatchDecision => d !== undefined);
  }

  /** Labels per candidate, undefined where no model could label it. Never throws. */
  private async label(
    cs: readonly WatchCandidate[],
  ): Promise<(MemoryLabel | undefined)[]> {
    const labels = Array.from<MemoryLabel | undefined>({length: cs.length});
    const groups = new Map<string, number[]>();

    for (const [i, c] of cs.entries()) {
      const key = `${c.projectId}\0${c.threadId}`;
      groups.set(key, [...(groups.get(key) ?? []), i]);
    }

    for (const idx of groups.values()) {
      const {projectId, threadId} = cs[idx[0]!]!;
      const model = this.deps.model(projectId, threadId);
      if (!model) continue;

      try {
        const memory = await this.memoryFor(projectId);
        const result = await (this.deps.classify ?? classifyCandidates)({
          model,
          items: idx.map(i => ({
            text: collapse(cs[i]!.text),
            scope: cs[i]!.scope,
            ...(cs[i]!.from && {from: cs[i]!.from}),
          })),
          memory: memory.map(e => ({id: e.id, text: e.text})),
          topics: memory.map(e => e.topic),
          project: this.projectName(projectId),
        });

        this.ledger.used(result.usage);
        for (const [k, i] of idx.entries()) labels[i] = result.labels[k];
      } catch (error) {
        console.warn('[memory-watch] could not label candidates:', error);
      }
    }

    return labels;
  }

  private async commit(
    c: WatchCandidate,
    label: MemoryLabel | undefined,
  ): Promise<WatchDecision> {
    const ctx = await this.context(c, label);
    const failed = runGuards([...PRE_GUARDS, ...POST_GUARDS], ctx);
    if (failed) return this.decide(ctx, 'dropped', failed.guard, failed.why);

    const p = plan({
      ctx,
      scopes: this.deps.scopes(c.projectId),
      rules: this.deps.rules(),
      agentSavesFreely: this.deps.agentSavesFreely?.() ?? false,
    });

    if (p.kind === 'drop')
      return this.decide(
        ctx,
        'dropped',
        {name: 'policy', stage: 'policy'},
        p.why,
      );

    const action = p.autoSave ? 'saved' : 'inbox';
    const policy = {name: 'policy', stage: 'policy'} as const;
    if (ctx.mode === 'shadow') return this.decide(ctx, action, policy, p.why);

    const source = `thread:${c.threadId}` as const;
    const reason = `${c.reason} (memory watch: ${c.source})`;
    const proposal = await this.deps.memory
      .propose({
        scope: p.scope,
        change: p.change,
        source,
        origin: isOutsideSource(c.from) ? 'tool' : 'agent',
        reason,
      })
      .catch((error: unknown) => {
        console.warn('[memory-watch] the store refused a proposal:', error);

        return undefined;
      });

    if (!proposal)
      return this.decide(
        ctx,
        'dropped',
        {name: 'store', stage: 'safety'},
        'The store refused it.',
      );

    this.ledger.admitted(
      c.threadId,
      p.autoSave ? undefined : proposal.id,
      c.source,
      ctx.text,
    );

    if (p.autoSave) await this.deps.memory.approve(proposal.id, source);

    return this.decide(ctx, action, policy, p.why, proposal.id);
  }

  // Cleanup

  /**
   * Looks over what's already in the project's and the user's memory with today's checks, and proposes removing or
   * moving what fails them. Only proposes: every change waits in the inbox for the user. Pinned entries, and ones
   * with a change waiting, are left alone.
   */
  async cleanup(projectId: string): Promise<CleanupReport> {
    const report: CleanupReport = {checked: 0, proposed: 0, skipped: 0};
    const s = this.deps.scopes(projectId);
    // And every outside system's shared memory: nothing else looks over those but dreaming.
    const systems = await Promise.resolve()
      .then(() => this.deps.memory.scopes())
      .then(all => all.map(a => a.scope).filter(sc => sc.kind === 'system'))
      .catch(() => [] as MemoryScope[]);

    const scopes = [{kind: 'user'} as MemoryScope, s.project, ...systems];
    const pending = await this.deps.memory.proposals();
    const busy = new Set(
      pending.flatMap(p => ('entryId' in p.change ? [p.change.entryId] : [])),
    );

    const entries = (
      await this.deps.memory.find({scopes, limit: WATCH_LIMITS.memoryForModel})
    ).filter(e => !e.pinned && !busy.has(e.id));

    report.checked = entries.length;
    if (!entries.length) return report;

    const model = this.deps.model(projectId, null);
    let labels: (MemoryLabel | undefined)[] = [];

    if (model)
      try {
        const result = await (this.deps.classify ?? classifyCandidates)({
          model,
          items: entries.map(e => ({
            text: e.text,
            scope:
              e.scope.kind === 'user'
                ? 'user'
                : e.scope.kind === 'system'
                  ? 'system'
                  : 'project',
            ...(e.evidence?.from && {from: e.evidence.from}),
          })),
          memory: entries.map(e => ({id: e.id, text: e.text})),
          topics: entries.map(e => e.topic),
          project: this.projectName(projectId),
        });

        this.ledger.used(result.usage);
        labels = result.labels;
      } catch (error) {
        console.warn('[memory-watch] cleanup could not label entries:', error);
      }

    // Oldest first, so of two that say the same thing the newer one goes.
    const order = entries
      .map((e, i) => ({e, label: labels[i]}))
      .sort((a, b) => a.e.createdAt - b.e.createdAt);

    const kept = new Set<string>();
    const source = 'memory-watch:cleanup';

    for (const {e, label} of order) {
      const verdict = judge(e, label, kept, s.project);
      if (!label && !verdict) report.skipped++;

      if (!verdict) {
        kept.add(e.id);
        continue;
      }

      for (const change of verdict.changes) {
        await this.deps.memory.propose({
          ...change,
          source,
          origin: 'agent',
          reason: `${verdict.why} (memory watch: cleanup)`,
        });

        report.proposed++;
      }
    }

    return report;
  }

  private decide(
    ctx: GuardContext,
    action: WatchDecision['action'],
    guard: Pick<Guard, 'name'> & {stage: WatchDecision['stage']},
    why: string,
    proposalId?: string,
  ): WatchDecision {
    const shadow = ctx.mode === 'shadow' && action !== 'dropped';
    const d: WatchDecision = {
      at: this.now(),
      source: ctx.candidate.source,
      threadId: ctx.candidate.threadId,
      text: ctx.text,
      action: shadow ? 'dropped' : action,
      stage: guard.stage,
      guard: guard.name,
      why: shadow ? `Shadow: would be ${action}. ${why}` : why,
      ...(ctx.label && {label: ctx.label}),
      ...(shadow && {shadow: true}),
      ...(proposalId && {proposalId}),
    };

    this.ledger.audit(d);

    return d;
  }
}

/** Why an existing entry should go or move, and the changes that would do it; undefined to keep it. */
export function judge(
  e: MemoryEntry,
  label: MemoryLabel | undefined,
  kept: ReadonlySet<string>,
  project: MemoryScope,
):
  | {why: string; changes: Pick<MemoryProposalInput, 'scope' | 'change'>[]}
  | undefined {
  const remove = [
    {scope: e.scope, change: {kind: 'remove', entryId: e.id} as const},
  ];

  if (e.text.length > WATCH_LIMITS.maxChars)
    return {
      why: `Longer than ${WATCH_LIMITS.maxChars} characters; worth rewriting or removing.`,
      changes: remove,
    };
  if (memoryDetailsText(e.details).length > WATCH_LIMITS.maxDetailChars)
    return {
      why: 'Its details read like notes, not a fact.',
      changes: remove,
    };
  if (!label) return undefined;
  if (label.sameAs && label.sameAs !== e.id && kept.has(label.sameAs))
    return {why: 'Says the same as an older entry.', changes: remove};
  if (
    label.kind === 'secret' ||
    label.kind === 'personal-data' ||
    label.kind === 'instruction' ||
    label.kind === 'measurement' ||
    label.kind === 'change-note' ||
    label.kind === 'agent-default'
  )
    return {
      why: `Labelled ${label.kind}: ${label.why}`,
      changes: remove,
    };
  if (label.mixed)
    return {
      why: `Covers more than one subject; worth splitting: ${label.why}`,
      changes: remove,
    };
  // A shared entry is looked at from one project, so "not about this project" says nothing about it.
  if (e.scope.kind === 'system' && !(label.about === 'system' && label.system))
    return undefined;
  if (label.about === 'elsewhere')
    return {
      why: `About something other than this project or the user: ${label.why}`,
      changes: remove,
    };

  const belongs: MemoryScope =
    label.about === 'user'
      ? {kind: 'user'}
      : label.about === 'system' && label.system
        ? {kind: 'system', name: label.system}
        : project;

  const where = (s: MemoryScope) =>
    s.kind === 'user'
      ? 'user'
      : s.kind === 'system'
        ? `system:${s.name}`
        : 'project';

  // Between the user's own memory, the project's and a system's: a fact in another of the project's repositories
  // stays where it is.
  if (where(belongs) !== where(e.scope))
    return {
      why: `Belongs in ${belongs.kind === 'user' ? "the user's own" : belongs.kind === 'system' ? `${belongs.name}'s shared` : "the project's"} memory.`,
      changes: [
        {
          scope: belongs,
          change: {
            kind: 'add',
            fields: {
              text: e.text,
              topic: e.topic,
              confidence: e.confidence,
              ...(e.details && {details: e.details}),
              ...(e.evidence && {evidence: e.evidence}),
              ...(e.kind && {kind: e.kind}),
              ...(e.expires && {expires: e.expires}),
            },
          },
        },
        ...remove,
      ],
    };

  return undefined;
}

/**
 * What a suggested fact (from the Observer or a review) becomes as a candidate, the same for both. The user's own
 * words are what memory is for; a fact the agent read from a file or a command was seen, and can be read again;
 * anything else is a guess.
 */
export function fromDurable(
  c: DurableCandidate,
  /** Why the source suggested it, when it's a guess. */
  guess: string,
): Pick<
  WatchCandidate,
  'scope' | 'text' | 'from' | 'details' | 'confidence' | 'reason'
> {
  const read = c.from?.startsWith('file:') || c.from?.startsWith('command:');
  const from = c.userSaid ? 'user' : c.from;

  return {
    scope: c.scope,
    text: c.text,
    ...(from && {from}),
    ...(c.details?.length && {details: c.details}),
    confidence: c.userSaid || read ? 'observed' : 'inferred',
    reason: c.userSaid
      ? 'The user said it.'
      : read
        ? `Read from ${c.from!.slice(0, 150)}.`
        : guess,
  };
}

/** The first guard that fails, with its reason, or undefined when all pass. */
export function runGuards(
  guards: readonly Guard[],
  ctx: GuardContext,
): {guard: Guard; why: string} | undefined {
  for (const guard of guards) {
    const v = guard.check(ctx);
    if (!v.pass) return {guard, why: v.why};
  }

  return undefined;
}
