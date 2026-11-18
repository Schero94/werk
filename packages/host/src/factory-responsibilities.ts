import {createHash, randomUUID} from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import {join} from 'node:path';

import {
  DEFAULT_AUTHORITY,
  DEFAULT_BUDGET,
  type FactoryBriefing,
  type FactorySignal,
  type LadderEvent,
  type Responsibility,
  type ResponsibilityInput,
  type ResponsibilitiesView,
  type ResponsibilityShown,
  type SimulateInput,
  type SimulationReport,
} from '@n8n-loop/protocol/host-api/factory-responsibility';
import {rankAsk} from '@n8n-loop/protocol/host-api/factory-responsibility';

import type {AppContext} from './app-context';
import {gitRoots} from './branch-sync';
import {factoryOf, type StoredWork} from './factory';
import {
  cleanTree,
  mainRef,
  runProbes,
  saveEvidence,
  tail,
} from './factory-probes';
import {reportOf, Simulator, seeded} from './factory-simulator';
import {computeStats} from './factory-stats';
import {localRepos} from './git';
import {writeFileAtomic} from './stores/durable-file';

const WEEK_MS = 7 * 24 * 3_600_000;
const SIGNALS_KEPT = 200;
const LADDER_KEPT = 50;

function normalize(r: Partial<Responsibility> & {id: string}): Responsibility {
  return {
    projectId: '',
    name: '',
    goal: '',
    probes: [],
    everyMinutes: 60,
    enabled: false,
    slug: r.id,
    createdAt: 0,
    ok: null,
    lastCheckedAt: null,
    failing: [],
    clean: 0,
    proposal: null,
    ladder: [],
    ...r,
    authority: {...DEFAULT_AUTHORITY, ...r.authority},
    budget: {...DEFAULT_BUDGET, ...r.budget},
  };
}

function slugOf(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 50) || 'responsibility'
  );
}

/** The policy as a file in the repository, so changes to what the factory may do are reviewed like any other. */
function policyFile(r: Responsibility): string {
  const a = r.authority;
  const list = (xs: string[]) => (xs.length ? xs.join(', ') : 'none');

  return `# ${r.name}

${r.goal}

Written by n8n Loop from the Factory page. Edit it there: the host enforces the policy, and the agent can't change it.

## Probes (every ${r.everyMinutes} min, on a clean checkout of main)
${r.probes.map(p => `- ${p.name}: \`${p.command}\``).join('\n')}

## Authority
- Merge: ${a.merge === 'auto-if' ? 'alone, when every condition below holds' : 'asks first'}
- Lines changed at most: ${a.maxLines}
- Paths allowed: ${a.allow.length ? list(a.allow) : 'anywhere'}
- Paths never touched to merge alone: ${list(a.deny)}
- Raise to merging alone after ${a.raiseAfter} clean merges in a row, and only with your approval
- Audit: ${a.auditPercent}% of merges done alone are pulled out for you to look at

## Budget
- Step refused at most ${r.budget.maxTries} times before the work stops and asks
- At most ${r.budget.maxWorkPerWeek} new pieces of work a week
`;
}

/**
 * Responsibilities: goals Factory keeps true on its own. A monitor runs each one's probes on a clean checkout of main;
 * a failure becomes Factory work (revert first, when a recent merge is to blame) with no one typing a goal; and what
 * the responsibility may do alone is a ladder the host moves: up when merges stay clean and you agree, down at once on
 * a regression, a send-back or a bad audit.
 */
export class Responsibilities {
  private readonly file: string;
  private readonly signalsDir: string;
  private readonly simulator: Simulator;
  private readonly running = new Set<string>();

  constructor(private readonly ctx: AppContext) {
    this.file = join(ctx.env.dataDir, 'responsibilities.json');
    this.signalsDir = join(ctx.env.dataDir, 'signals');
    this.simulator = new Simulator(join(ctx.env.dataDir, 'simulations'));
  }

  private read(): Responsibility[] {
    try {
      const data = JSON.parse(readFileSync(this.file, 'utf8')) as {
        responsibilities?: (Partial<Responsibility> & {id: string})[];
      };

      return (data.responsibilities ?? []).map(normalize);
    } catch {
      return [];
    }
  }

  private write(all: Responsibility[]): void {
    writeFileAtomic(
      this.file,
      JSON.stringify({responsibilities: all}, null, 2),
    );

    this.ctx.events.push('factoryChanged', null);
  }

  private update(
    id: string,
    change: (r: Responsibility) => void,
  ): Responsibility | undefined {
    const all = this.read();
    const r = all.find(x => x.id === id);
    if (!r) return undefined;
    change(r);
    this.write(all);

    return r;
  }

  find(id: string | null | undefined): Responsibility | undefined {
    return id ? this.read().find(r => r.id === id) : undefined;
  }

  // ---- signals

  private signalsFile(id: string): string {
    return join(this.signalsDir, `${id}.jsonl`);
  }

  signals(id: string): FactorySignal[] {
    const file = this.signalsFile(id);
    if (!existsSync(file)) return [];

    return readFileSync(file, 'utf8')
      .split('\n')
      .filter(Boolean)
      .map(l => JSON.parse(l) as FactorySignal);
  }

  private signal(s: Omit<FactorySignal, 'id' | 'at'>): FactorySignal {
    const full = {id: randomUUID(), at: Date.now(), ...s};
    mkdirSync(this.signalsDir, {recursive: true});
    appendFileSync(
      this.signalsFile(s.responsibilityId),
      `${JSON.stringify(full)}\n`,
    );

    return full;
  }

  // ---- view and settings

  private weekWork(r: Responsibility, work: StoredWork[], now = Date.now()) {
    return work.filter(
      w => w.source?.responsibilityId === r.id && now - w.createdAt < WEEK_MS,
    ).length;
  }

  view(): ResponsibilitiesView {
    const work = factoryOf(this.ctx).stored();
    const all = this.read().filter(r => this.ctx.store.project(r.projectId));

    const shown: ResponsibilityShown[] = all.map(r => {
      const own = work.filter(w => w.source?.responsibilityId === r.id);

      return {
        ...r,
        open: own.filter(w => w.state === 'running' || w.state === 'needs-you')
          .length,
        weekWork: this.weekWork(r, work),
        stats: computeStats(own),
      };
    });

    const signals = all
      .flatMap(r => this.signals(r.id))
      .sort((a, b) => b.at - a.at)
      .slice(0, SIGNALS_KEPT);

    return {
      responsibilities: shown,
      signals,
      simulation: this.mergedReport(all),
      stats: computeStats(work),
      projectStats: Object.fromEntries(
        [...new Set(work.map(w => w.projectId))].map(id => [
          id,
          computeStats(work.filter(w => w.projectId === id)),
        ]),
      ),
    };
  }

  private mergedReport(all: Responsibility[]): SimulationReport {
    return reportOf(all.flatMap(r => this.simulator.rounds(r.id)));
  }

  async save(
    id: string | null,
    input: ResponsibilityInput,
  ): Promise<Responsibility> {
    if (!this.ctx.store.project(input.projectId))
      throw new Error('That project is gone.');

    const all = this.read();
    const old = id ? all.find(r => r.id === id) : undefined;
    if (id && !old) throw new Error('That responsibility is gone.');

    const taken = new Set(all.filter(r => r.id !== id).map(r => r.slug));
    let slug = old?.slug ?? slugOf(input.name);
    for (let n = 2; taken.has(slug); n++) slug = `${slugOf(input.name)}-${n}`;

    const r = normalize({
      ...(old ?? {id: randomUUID(), createdAt: Date.now()}),
      ...input,
      slug,
    });

    // Raising the authority is the ratchet's to do, with the user's yes, not a form's: a save keeps the level it had.
    if (old) r.authority = {...r.authority, merge: old.authority.merge};

    this.write([...all.filter(x => x.id !== r.id), r]);
    await this.mirror(r);

    return r;
  }

  /** Writes the policy to `.factory/responsibilities/<slug>.md` in the main checkout. Left uncommitted, for the user to review. */
  private async mirror(r: Responsibility): Promise<void> {
    const project = this.ctx.store.project(r.projectId);
    const root = project && (await gitRoots(project))[0];
    if (!root) return;
    const dir = join(root, '.factory', 'responsibilities');
    mkdirSync(dir, {recursive: true});
    writeFileSync(join(dir, `${r.slug}.md`), policyFile(r));
  }

  remove(id: string): void {
    this.write(this.read().filter(r => r.id !== id));
  }

  // ---- the monitor

  /** Checks the responsibilities that are due. Called every minute by Factory. */
  tick(now = Date.now()): void {
    for (const r of this.read()) {
      if (!r.enabled || this.running.has(r.id)) continue;
      const due =
        r.lastCheckedAt === null ||
        now - r.lastCheckedAt >= r.everyMinutes * 60_000;

      if (due)
        void this.check(r.id).catch(err =>
          console.warn('[factory] check failed:', err),
        );
    }
  }

  /**
   * Runs a responsibility's probes on a clean checkout of main. Each failure becomes a signal and, unless the same
   * problem already has open work or the week's budget is spent, Factory work: a revert first when the last check
   * passed and a merge landed since.
   */
  async check(id: string): Promise<FactorySignal[]> {
    const r = this.find(id);
    if (!r) throw new Error('That responsibility is gone.');
    if (this.running.has(id)) throw new Error('It is being checked already.');
    this.running.add(id);

    try {
      const project = this.ctx.store.project(r.projectId);
      const root = project && (await gitRoots(project))[0];
      if (!root)
        throw new Error("None of this project's folders is a git repository.");

      const ref = await mainRef(root);
      const dir = await cleanTree(
        root,
        join(this.ctx.env.dataDir, 'probe', r.id),
        ref,
      );

      const results = await runProbes(dir, r.probes, r.setup);
      const stamp = Date.now();
      const out: FactorySignal[] = [];
      const failing = results.filter(x => !x.ok);
      const wasOk = r.ok;
      const lastGreen = r.lastCheckedAt;

      for (const f of failing) {
        const evidence = saveEvidence(
          join(this.signalsDir, 'evidence', r.id),
          stamp,
          f.probe.name,
          f.output,
        );

        out.push(
          await this.fail(r, f.probe.name, f.output, evidence, {
            suspect: wasOk === true ? lastGreen : null,
          }),
        );
      }

      if (!failing.length && wasOk !== true)
        out.push(
          this.signal({
            responsibilityId: r.id,
            source: 'probe',
            kind: 'check-passed',
            fingerprint: `${r.id}:all`,
            summary: `Every probe passes${wasOk === false ? ' again' : ''}.`,
            action: 'none',
            workId: null,
            evidence: null,
            round: null,
          }),
        );

      this.update(r.id, x => {
        x.ok = failing.length === 0;
        x.lastCheckedAt = stamp;
        x.failing = failing.map(f => f.probe.name);
      });

      return out;
    } finally {
      this.running.delete(id);
    }
  }

  /** A failing probe: one signal, and the work it calls for. */
  private async fail(
    r: Responsibility,
    probe: string,
    output: string,
    evidence: string,
    context: {suspect: number | null},
  ): Promise<FactorySignal> {
    const fingerprint = `${r.id}:${probe}`;
    const factory = factoryOf(this.ctx);
    const work = factory.stored();

    const base = {
      responsibilityId: r.id,
      source: 'probe' as const,
      kind: 'check-failed' as const,
      fingerprint,
      summary:
        `${probe} fails: ${tail(output, 3).split('\n').pop() ?? ''}`.slice(
          0,
          300,
        ),
      evidence,
      round: null,
    };

    const open = work.find(
      w =>
        w.source?.fingerprint === fingerprint &&
        (w.state === 'running' || w.state === 'needs-you'),
    );

    if (open)
      return this.signal({
        ...base,
        action: 'already-open',
        workId: open.id,
      });

    if (this.weekWork(r, work) >= r.budget.maxWorkPerWeek)
      return this.signal({...base, action: 'held-budget', workId: null});

    // A merge since the last green check is the likeliest cause: undo it first, fix it as separate work.
    const suspect =
      context.suspect === null
        ? undefined
        : work
            .filter(
              w =>
                w.projectId === r.projectId &&
                w.mergedAt !== null &&
                w.mergedAt > (context.suspect ?? 0),
            )
            .sort((a, b) => (b.mergedAt ?? 0) - (a.mergedAt ?? 0))[0];

    const evidenceText = tail(output);

    const goal = suspect
      ? `Revert "${suspect.title}"${suspect.pr ? ` (${suspect.pr})` : ''} first: it merged after the last green check, and "${probe}" now fails on main.\n\nResponsibility: ${r.name}: ${r.goal}\n\nThe failing command's output:\n${evidenceText}\n\nOpen the revert, prove the probe passes again, and note in lessons.md what the change broke. The fix for the original goal is separate work.`
      : `"${probe}" fails on main.\n\nResponsibility: ${r.name}: ${r.goal}\n\nThe failing command's output:\n${evidenceText}\n\nFind the cause and fix it, proving the probe passes again.`;

    try {
      const started = await factory.start(
        {projectId: r.projectId, goal},
        {
          threadId: null,
          automationId: null,
          workId: suspect?.id ?? null,
          responsibilityId: r.id,
          fingerprint,
          ...(suspect && {revert: true}),
        },
      );

      if (suspect) factory.regressed(suspect.id);
      if (suspect) this.outcome(suspect.id, 'regression');

      return this.signal({...base, action: 'started-work', workId: started.id});
    } catch (err) {
      return this.signal({
        ...base,
        summary:
          `${base.summary} (Factory couldn't take it: ${err instanceof Error ? err.message : String(err)})`.slice(
            0,
            400,
          ),
        action: 'none',
        workId: null,
      });
    }
  }

  // ---- the simulator

  /**
   * Plays rounds against the responsibility's probes in scratch worktrees: some break something first, some don't.
   * Signals from it are marked simulated and never start work: the point is to score the monitor, not to churn the repo.
   */
  async simulate(id: string, input: SimulateInput): Promise<SimulationReport> {
    const r = this.find(id);
    if (!r) throw new Error('That responsibility is gone.');
    if (this.running.has(id)) throw new Error('It is being checked already.');
    this.running.add(id);

    try {
      const project = this.ctx.store.project(r.projectId);
      const root = project && (await gitRoots(project))[0];
      if (!root)
        throw new Error("None of this project's folders is a git repository.");
      const ref = await mainRef(root);

      // Mixed order, so the monitor can't learn that the first rounds break something.
      const order = [
        ...Array<boolean>(input.injected).fill(true),
        ...Array<boolean>(input.clean).fill(false),
      ];

      const next = seeded(Date.now());
      order.sort(() => next() - 0.5);

      for (const injected of order) {
        const round = await this.simulator.round(root, ref, r.id, {
          probes: r.probes,
          setup: r.setup,
          injected,
          seed: Math.floor(next() * 2 ** 31),
        });

        this.signal({
          responsibilityId: r.id,
          source: 'simulated',
          kind:
            round.outcome === 'caught' || round.outcome === 'false-alarm'
              ? 'check-failed'
              : 'check-passed',
          fingerprint: `sim:${round.id}`,
          summary: `Round ${round.id}: ${
            round.injected
              ? `broke ${round.file} (${round.fault}); ${round.outcome}`
              : round.outcome === 'false-alarm'
                ? 'nothing broken, but a probe failed'
                : 'nothing broken, all clear'
          }.`,
          action: round.outcome === 'caught' ? 'would-start' : 'none',
          workId: null,
          evidence: null,
          round: round.id,
        });
      }

      this.ctx.events.push('factoryChanged', null);

      return this.simulator.report(r.id);
    } finally {
      this.running.delete(id);
    }
  }

  /** How well the monitor has done against the simulator for this responsibility, or null before enough rounds to say. */
  private detectionHolds(r: Responsibility): boolean {
    const report = this.simulator.report(r.id);

    return report.injected < 5 || (report.recall ?? 1) >= 0.8;
  }

  // ---- authority

  /**
   * Whether a piece of work may merge on its own: its responsibility's policy has to be `auto-if` and every condition
   * hold. Otherwise `hold` says why it asks, so the page can show it.
   */
  async decide(
    w: StoredWork,
    tree: string,
  ): Promise<{auto: boolean; hold: string | null}> {
    const r = this.find(w.source?.responsibilityId);
    if (!r || r.authority.merge !== 'auto-if') return {auto: false, hold: null};
    const a = r.authority;

    const verify = [...w.history].reverse().find(h => h.step === 'verify');
    if (!verify?.confidence)
      return {auto: false, hold: 'Verify gave no confidence.'};
    if (verify.confidence === 'low')
      return {auto: false, hold: 'Verify was only low-confidence.'};

    if (w.source?.revert) return {auto: false, hold: 'It is a revert.'};

    let numstat = '';

    try {
      numstat = await localRepos.git(tree, [
        'diff',
        '--numstat',
        w.base ?? 'HEAD~1',
        'HEAD',
        '--',
        '.',
        ':(exclude).factory',
      ]);
    } catch {
      return {auto: false, hold: "The host couldn't read the change's size."};
    }

    let lines = 0;
    const files: string[] = [];

    for (const row of numstat.split('\n').filter(Boolean)) {
      const [added, removed, ...path] = row.split('\t');
      lines += (Number(added) || 0) + (Number(removed) || 0);
      files.push(path.join('\t'));
    }

    if (lines > a.maxLines)
      return {
        auto: false,
        hold: `It changes ${lines} lines; the limit to merge alone is ${a.maxLines}.`,
      };

    const denied = files.find(f =>
      a.deny.some(d => f.startsWith(d) || f === d),
    );

    if (denied)
      return {auto: false, hold: `It touches ${denied}, which is off limits.`};

    const outside = a.allow.length
      ? files.find(f => !a.allow.some(p => f.startsWith(p)))
      : undefined;

    if (outside)
      return {
        auto: false,
        hold: `It touches ${outside}, outside the allowed paths.`,
      };

    return {auto: true, hold: null};
  }

  /** Whether an auto-merged piece is pulled out for the user to audit. Decided by its id, so it is the same every time. */
  sampled(w: StoredWork): boolean {
    const r = this.find(w.source?.responsibilityId);
    if (!r?.authority.auditPercent) return false;
    const h = createHash('sha256').update(w.id).digest().readUInt16BE(0) % 100;

    return h < r.authority.auditPercent;
  }

  /** The most refusals one step may take before the work stops and asks; null for work with no responsibility. */
  maxTries(w: StoredWork): number | null {
    return this.find(w.source?.responsibilityId)?.budget.maxTries ?? null;
  }

  // ---- the ladder

  /**
   * What happened to a piece of work that came from a responsibility. A clean merge moves it toward a raise (which only
   * the user can grant); a regression, a send-back or a bad audit drops it back to asking, at once.
   */
  outcome(
    workId: string,
    kind: 'clean' | 'regression' | 'sent-back' | 'audit-bad',
  ): void {
    const w = factoryOf(this.ctx)
      .stored()
      .find(x => x.id === workId);

    const id = w?.source?.responsibilityId;
    if (!id || !w) return;

    this.update(id, r => {
      const log = (e: Omit<LadderEvent, 'at'>) => {
        r.ladder = [{at: Date.now(), workId, ...e}, ...r.ladder].slice(
          0,
          LADDER_KEPT,
        );
      };

      if (kind === 'clean') {
        r.clean += 1;

        if (
          r.authority.merge === 'ask' &&
          !r.proposal &&
          r.clean >= r.authority.raiseAfter
        ) {
          if (this.detectionHolds(r)) {
            const reason = `${r.clean} merges in a row with no regression and no send-back.`;
            r.proposal = {at: Date.now(), reason};
            log({kind: 'proposed', reason});
          }
        }

        return;
      }

      r.clean = 0;
      r.proposal = null;

      if (r.authority.merge === 'auto-if') {
        r.authority = {...r.authority, merge: 'ask'};

        log({
          kind: 'demoted',
          reason: {
            regression: `"${w.title}" caused a regression.`,
            'sent-back': `You sent "${w.title}" back.`,
            'audit-bad': `An audit of "${w.title}" found a problem.`,
          }[kind],
        });
      }
    });
  }

  /** The user's answer to a proposed raise. */
  answerProposal(id: string, approve: boolean): Responsibility {
    const r = this.update(id, x => {
      if (!x.proposal) throw new Error('Nothing is proposed.');
      const reason = x.proposal.reason;
      x.proposal = null;

      if (approve) {
        x.authority = {...x.authority, merge: 'auto-if'};
        x.ladder = [
          {at: Date.now(), kind: 'raised' as const, reason},
          ...x.ladder,
        ].slice(0, LADDER_KEPT);
      } else {
        x.clean = 0;
        x.ladder = [
          {at: Date.now(), kind: 'declined' as const, reason},
          ...x.ladder,
        ].slice(0, LADDER_KEPT);
      }
    });

    if (!r) throw new Error('That responsibility is gone.');

    return r;
  }

  // ---- the briefing

  briefing(projectId: string, since: number): FactoryBriefing {
    const factory = factoryOf(this.ctx);
    const work = factory.stored().filter(w => w.projectId === projectId);
    const shown = factory.view().work.filter(w => w.projectId === projectId);
    const at = (w: StoredWork) => w.mergedAt ?? w.updatedAt;
    const item = (w: StoredWork, note: string) => ({
      workId: w.id,
      title: w.title,
      at: at(w),
      note,
    });

    const merged = work.filter(w => w.mergedAt !== null && w.mergedAt >= since);
    const regressed = new Set(
      work.flatMap(w => (w.source?.workId ? [w.source.workId] : [])),
    );

    return {
      since,
      shipped: merged.map(w => item(w, w.pr ?? 'Merged')),
      decided: merged
        .filter(w => w.autoMerged)
        .map(w => item(w, 'Merged by the responsibility, with no ask.')),
      reverted: work
        .filter(w => w.source?.revert && w.createdAt >= since)
        .map(w => item(w, 'Opened to undo a change that broke main.')),
      unsure: work
        .filter(
          w =>
            w.audit === 'pending' ||
            (w.mergedAt !== null &&
              w.mergedAt >= since &&
              (w.history.find(h => h.step === 'verify')?.confidence === 'low' ||
                regressed.has(w.id))),
        )
        .map(w =>
          item(
            w,
            w.audit === 'pending'
              ? 'Waiting for your audit.'
              : regressed.has(w.id)
                ? 'A regression was found after it merged.'
                : 'Verify was low-confidence.',
          ),
        ),
      proposals: this.read()
        .filter(r => r.projectId === projectId && r.proposal)
        .map(r => ({
          responsibilityId: r.id,
          name: r.name,
          reason: r.proposal!.reason,
        })),
      needsYou: shown.filter(w => rankAsk(w).score > 0).length,
    };
  }
}

const instances = new WeakMap<AppContext, Responsibilities>();

export function responsibilitiesOf(ctx: AppContext): Responsibilities {
  let r = instances.get(ctx);

  if (!r) {
    r = new Responsibilities(ctx);
    instances.set(ctx, r);
  }

  return r;
}
