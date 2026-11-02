import {
  classifyCandidates,
  type DurableCandidate,
  type MemoryLabel,
  reviewThread,
} from '@rokura/core';
import type {CoreEvent, MemoryScope} from '@rokura/protocol';

import {DETECTORS} from './detectors';
import {POST_GUARDS, PRE_GUARDS} from './guards';
import {Ledger} from './ledger';
import {WATCH_LIMITS} from './limits';
import {plan} from './policy';
import {collapse} from './text';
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
 *   detectors ──candidates──▶ ┐
 *   detectors ──review──▶ review model ──▶ ├─▶ pre guards ─▶ classifier ─▶ pre + post guards ─▶ policy ─▶ store
 *   Observer ──candidates──▶ ┘                                                                   │
 *                                                          ledger (budgets, rejections, feedback, audit) ◀┘
 *
 * Detectors (./detectors) turn thread events into candidates or review requests. Guards (./guards) are independent
 * checks run in order; the first that fails drops the candidate. The classifier labels survivors in one model call
 * per thread; without it, nothing is saved without the user. The policy (./policy) holds the invariants no rule can
 * lift. The ledger (./ledger) owns all persisted state. In `shadow` mode every step runs but nothing is written to
 * memory. The in-chat memory tool, where the user watches the agent act, and dreaming keep their own paths.
 */

interface ThreadState {
  transcript: string[];
  assistant: string;
  detectors: Map<string, unknown>;
  requests: ReviewRequest[];
  timer?: NodeJS.Timeout;
}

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

  /** The Observer's durable facts, found while it condensed a thread. */
  observed(
    projectId: string,
    threadId: string,
    candidates: readonly DurableCandidate[],
  ): void {
    void this.submit(
      candidates.map(c => ({
        source: 'observer',
        projectId,
        threadId,
        scope: c.scope,
        text: c.text,
        confidence: 'observed',
        reason: 'Noticed while condensing the thread.',
      })),
    );
  }

  private thread(threadId: string): ThreadState {
    let t = this.threads.get(threadId);

    if (!t) {
      t = {
        transcript: [],
        assistant: '',
        detectors: new Map(DETECTORS.map(d => [d.name, d.init()])),
        requests: [],
      };

      this.threads.set(threadId, t);
    }

    return t;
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
      case 'turn.steered':
        this.push(t, `User: ${event.text.trim()}`);
        break;
      case 'assistant.delta':
        t.assistant = (t.assistant + event.text).slice(-2000);
        break;
      case 'tool.finished':
        this.push(
          t,
          `Tool${event.ok ? '' : ' (failed)'}: ${event.summary.slice(0, 200)}`,
        );

        break;
      case 'turn.finished':
        if (t.assistant) this.push(t, `Agent: ${t.assistant}`);
        t.assistant = '';
        break;
    }
  }

  private push(t: ThreadState, line: string): void {
    t.transcript.push(line);
    let size = t.transcript.reduce((n, l) => n + l.length, 0);
    while (size > WATCH_LIMITS.transcriptChars && t.transcript.length > 1)
      size -= t.transcript.shift()!.length;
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
      const result = await (this.deps.review ?? reviewThread)({
        model,
        memory: existing.map(e => `- ${e.text}`).join('\n') || '(empty)',
        transcript: t.transcript.join('\n'),
        redirections,
      });

      this.ledger.used(result.usage);

      await this.submit(
        result.candidates.map(c => ({
          source,
          projectId,
          threadId,
          scope: c.scope,
          text: c.text,
          confidence: 'inferred',
          reason:
            source === 'redirection'
              ? 'The user redirected the agent.'
              : 'Found when looking back over the thread.',
        })),
      );
    } catch (error) {
      console.warn('[memory-watch] review failed:', error);
    }
  }

  private scopesFor(projectId: string): MemoryScope[] {
    const s = this.deps.scopes(projectId);

    return [{kind: 'user'}, s.project, ...s.alsoRead];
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
    const [entries, pending] = await Promise.all([
      this.deps.memory.find({
        scopes: this.scopesFor(c.projectId),
        all: true,
        limit: 500,
      }),
      this.deps.memory.proposals(),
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
          })),
          memory: memory.map(e => ({id: e.id, text: e.text})),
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
        origin: 'agent',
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
