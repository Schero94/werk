import {z} from 'zod';

import type {FactoryWork} from './factory.ts';

/**
 * Responsibilities: a goal Factory keeps true on its own ("main stays green"), with the checks that say whether it is,
 * what it may do without asking, and what it may spend. Work is what a responsibility produces, not only what you type.
 * Everything here runs on the user's machine: probes are commands, signals are files, and the simulator plays production.
 */

/** A check the monitor runs on a clean checkout of the project's main branch. It passes when the command exits 0. */
export const ResponsibilityProbe = z.object({
  name: z.string().trim().min(1).max(80),
  command: z.string().trim().min(1).max(1000),
  timeoutSec: z.number().int().min(5).max(3600).optional(),
});
export type ResponsibilityProbe = z.infer<typeof ResponsibilityProbe>;

/** What a responsibility's work may do without asking. The host enforces it; the agent can't change it. */
export const ResponsibilityAuthority = z.object({
  /** `ask` always asks before merging; `auto-if` merges alone when every condition below holds. */
  merge: z.enum(['ask', 'auto-if']),
  /** Most lines a change may touch (outside `.factory/`) to merge alone. */
  maxLines: z.number().int().min(1).max(5000),
  /** Path prefixes a change may touch; empty for anywhere. */
  allow: z.array(z.string().trim().min(1).max(200)).max(50),
  /** Path prefixes a change may never touch to merge alone. */
  deny: z.array(z.string().trim().min(1).max(200)).max(50),
  /** Clean merges in a row before the host proposes raising `ask` to `auto-if`. */
  raiseAfter: z.number().int().min(1).max(100),
  /** Share of merges done alone (0–100) pulled out for the user to audit afterwards. */
  auditPercent: z.number().int().min(0).max(100),
});
export type ResponsibilityAuthority = z.infer<typeof ResponsibilityAuthority>;

export const ResponsibilityBudget = z.object({
  /** Times the host may refuse one step before the work stops and asks. */
  maxTries: z.number().int().min(1).max(20),
  /** New work a responsibility may start per rolling week. */
  maxWorkPerWeek: z.number().int().min(1).max(100),
});
export type ResponsibilityBudget = z.infer<typeof ResponsibilityBudget>;

export const DEFAULT_AUTHORITY: ResponsibilityAuthority = {
  merge: 'ask',
  maxLines: 200,
  allow: [],
  deny: ['.github/', 'package.json', 'pnpm-lock.yaml'],
  raiseAfter: 10,
  auditPercent: 20,
};

export const DEFAULT_BUDGET: ResponsibilityBudget = {
  maxTries: 5,
  maxWorkPerWeek: 10,
};

export const ResponsibilityInput = z.object({
  projectId: z.string().min(1).max(200),
  name: z.string().trim().min(1).max(120),
  /** What should stay true, in the user's words. */
  goal: z.string().trim().min(1).max(5000),
  /** Run once on a fresh checkout before the probes, e.g. `pnpm install --offline`. */
  setup: z.string().trim().max(1000).optional(),
  probes: z.array(ResponsibilityProbe).min(1).max(8),
  /** How often the monitor runs the probes, in minutes. */
  everyMinutes: z
    .number()
    .int()
    .min(1)
    .max(7 * 24 * 60),
  authority: ResponsibilityAuthority,
  budget: ResponsibilityBudget,
  enabled: z.boolean(),
});
export type ResponsibilityInput = z.infer<typeof ResponsibilityInput>;

/** One thing the authority ladder did: proposed a raise, raised it, or dropped it. */
export interface LadderEvent {
  at: number;
  kind: 'proposed' | 'raised' | 'declined' | 'demoted';
  reason: string;
  /** The work that caused it. */
  workId?: string;
}

export interface Responsibility extends ResponsibilityInput {
  id: string;
  slug: string;
  createdAt: number;
  /** After the last check: whether every probe passed; null before the first. */
  ok: boolean | null;
  lastCheckedAt: number | null;
  /** The probes failing now, by name. */
  failing: string[];
  /** Merges in a row with no regression in the watch window and no send-back. */
  clean: number;
  /** Set when `clean` reaches `authority.raiseAfter` and the user hasn't answered. */
  proposal: {at: number; reason: string} | null;
  ladder: LadderEvent[];
}

/** One observation about the project: a probe failed or passed, or a simulation did something. */
export interface FactorySignal {
  id: string;
  at: number;
  responsibilityId: string;
  /** `simulated` ones come from the simulator and never start real work or count as real track record. */
  source: 'probe' | 'simulated' | 'manual';
  kind: 'check-failed' | 'check-passed';
  /** Same fingerprint, same problem: one open piece of work per fingerprint. */
  fingerprint: string;
  summary: string;
  /** What the monitor did about it. */
  action:
    | 'none'
    | 'started-work'
    | 'already-open'
    | 'held-budget'
    | 'would-start';
  workId: string | null;
  /** The log of the failing command, kept in the data folder. */
  evidence: string | null;
  round: string | null;
}

export const SimulateInput = z.object({
  /** Rounds that break something first. */
  injected: z.number().int().min(0).max(20),
  /** Rounds that break nothing, to count false alarms. */
  clean: z.number().int().min(0).max(20),
});
export type SimulateInput = z.infer<typeof SimulateInput>;

export interface SimulationRound {
  id: string;
  at: number;
  injected: boolean;
  /** What was broken, e.g. `flip-comparison`; null for a clean round. */
  fault: string | null;
  file: string | null;
  /** `caught`: broke it and a probe failed. `missed`: broke it, nothing failed. `false-alarm`: broke nothing, a probe failed. */
  outcome: 'caught' | 'missed' | 'false-alarm' | 'clear';
  ms: number;
}

export interface SimulationReport {
  rounds: SimulationRound[];
  injected: number;
  caught: number;
  missed: number;
  falseAlarms: number;
  clean: number;
  /** Caught over injected, or null with no injected round yet. */
  recall: number | null;
}

/** How the user's trust in the factory has gone, from what it recorded. */
export interface FactoryStats {
  merged: number;
  /** Merged with no step refused or sent back on the way. */
  firstTime: number;
  sentBack: number;
  /** Times it asked the user for something (spec, merge, a stop). */
  touches: number;
  /** Merged work a watch later found a regression in. */
  regressions: number;
  /** Merged by the host's own rule, with no ask. */
  autoMerged: number;
  audits: {pending: number; ok: number; bad: number};
  /** Merged with the same model family building and verifying it. */
  selfVerified: number;
  /** How each questioned step's questioner has done: rounds it ran, questions it asked, ones that changed the work, steps it passed that were sent back or regressed later. */
  questioners: {
    step: string;
    rounds: number;
    asked: number;
    changed: number;
    missed: number;
    /** Follow-ups it asked after an answer. */
    followUps: number;
    /** Questions the agent moved on over, and of those, ones on work that was later sent back or regressed. */
    overruled: number;
    overruledWrong: number;
    /** Answers that said they changed the work when the host saw no change. */
    overclaimed: number;
  }[];
  /** How often what Verify said held, by its stated confidence. */
  calibration: {
    confidence: 'low' | 'medium' | 'high';
    merged: number;
    regressed: number;
  }[];
}

export interface ResponsibilityShown extends Responsibility {
  /** Work it started that is still going, and all it started this week. */
  open: number;
  weekWork: number;
  stats: FactoryStats;
}

export interface ResponsibilitiesView {
  responsibilities: ResponsibilityShown[];
  /** Newest first. */
  signals: FactorySignal[];
  simulation: SimulationReport;
  stats: FactoryStats;
  /** The same, counting only one project's work; a project with no work yet is absent. */
  projectStats: Record<string, FactoryStats>;
}

export interface BriefingItem {
  workId: string;
  title: string;
  at: number;
  note: string;
}

/** What happened since the user last looked, so they don't have to read the queue. */
export interface FactoryBriefing {
  since: number;
  shipped: BriefingItem[];
  /** Merged by the host's own rule. */
  decided: BriefingItem[];
  reverted: BriefingItem[];
  /** Low confidence, or waiting for an audit. */
  unsure: BriefingItem[];
  proposals: {responsibilityId: string; name: string; reason: string}[];
  /** Pieces that ask for the user, most pressing first. */
  needsYou: number;
}

/** Why a piece of work should be looked at before another, and a score to sort by: higher first. */
export function rankAsk(w: FactoryWork): {score: number; reason: string} {
  if (w.source?.revert)
    return {score: 100, reason: 'A merged change broke something.'};
  if (w.source?.workId)
    return {score: 90, reason: 'A follow-up to a regression.'};

  switch (w.askKind) {
    case 'question':
      return {score: 80, reason: 'It is blocked on your answer.'};
    case 'stopped':
      return {score: 70, reason: 'It stopped and nothing is moving it.'};
    case 'merge':
      return {
        score: 60,
        reason: w.holdReason ?? 'Proven and verified; waiting for your merge.',
      };
    case 'spec':
      return {
        score: 40,
        reason: 'Nothing starts until you approve its checks.',
      };
    default:
      return {score: 0, reason: ''};
  }
}

/**
 * A question a questioner asks of every piece of work at a step, learned from a mistake. It earns its place by yield:
 * how often answering it changed the work. One that never does is dropped; one that does is kept.
 */
export interface StandingQuestion {
  id: string;
  projectId: string;
  step: 'spec' | 'build' | 'prove';
  text: string;
  why: string;
  /** Where it came from: a seed, or the mistake it was learned from. */
  from: string;
  /** On trial until its first yield; trial questions are dropped sooner. */
  trial: boolean;
  asked: number;
  changed: number;
  /** Times the agent moved on over it and the work then went wrong: the question was right. Counts as yield. */
  vindicated?: number;
  /** Dropped for no yield, or removed by the user. Kept so the same question isn't learned again. */
  dropped: boolean;
  createdAt: number;
}

/** Questioners scored on past mistakes: of the cases where work was sent back or regressed, how many a question would have caught. */
export interface QuestionerDrill {
  /** Absent on drills stored before they were kept per project; those are not shown. */
  projectId?: string;
  step: 'spec' | 'build' | 'prove';
  at: number;
  /** Past mistakes the questioner was replayed on, and how many of them a question would have caught. */
  cases: number;
  caught: number;
}

export interface QuestionersView {
  standing: StandingQuestion[];
  drills: QuestionerDrill[];
  /** Per project and step, how many past mistakes a drill would replay right now. */
  replayable: {
    projectId: string;
    step: 'spec' | 'build' | 'prove';
    count: number;
  }[];
}
