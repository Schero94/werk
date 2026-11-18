import {z} from 'zod';

import type {FactoryWork} from './factory.ts';

/**
 * Responsibilities: what Factory has learned to keep true in a project. Nobody types one in. Each comes from a mistake
 * that reached main or the user (a regression, a merge sent back, a bad audit), as the check that would have caught it,
 * replayed on that mistake. The user only says keep it or not. What it may do alone is earned from its own record and
 * worked out by the host every time, never set. Everything runs on the user's machine: checks are commands, signals are
 * files, and the simulator plays production.
 */

/** A check the monitor runs on a clean checkout of the project's main branch. It passes when the command exits 0. */
export const ResponsibilityProbe = z.object({
  name: z.string().trim().min(1).max(80),
  command: z.string().trim().min(1).max(1000),
  timeoutSec: z.number().int().min(5).max(3600).optional(),
});
export type ResponsibilityProbe = z.infer<typeof ResponsibilityProbe>;

/**
 * Where a responsibility is in its life. `learning`: seen once and its check not yet shown to catch the mistake, so it
 * waits for more evidence. `proposed`: shown to catch it, or seen again; the user decides. `kept`: checked whenever main
 * moves. `paused`: kept but not checked. `declined`: the user said no; kept so the same thing isn't proposed again.
 */
export const ResponsibilityStatus = z.enum([
  'learning',
  'proposed',
  'kept',
  'paused',
  'declined',
]);
export type ResponsibilityStatus = z.infer<typeof ResponsibilityStatus>;

/** How a mistake was found: a watch or a check found main broken, the user sent a merge back, or an audit found it wrong. */
export type MistakeKind = 'regression' | 'sent-back' | 'audit-bad';

/** A mistake a responsibility was learned from. */
export interface LearnedFrom {
  at: number;
  workId: string;
  title: string;
  /** What went wrong, in the words of whoever found it. */
  mistake: string;
  kind: MistakeKind;
}

/**
 * The learned check replayed on the mistake it came from: it earns its place by failing on the change that broke things
 * and passing on the commit before it. A check that fails on both, or passes on both, can't tell them apart.
 */
export interface CheckReplay {
  at: number;
  /** Short commits: the broken change and the one before it. */
  bad: string;
  good: string;
  failedOnBad: boolean;
  passedOnGood: boolean;
}

/**
 * What a responsibility may do alone, worked out by the host from its own merges every time it is read. Nothing here is
 * stored or typed in; it rises with merges that held and falls at once with one that didn't.
 */
export interface EarnedLimits {
  /** Its merges, and of those the ones that held: no regression, no send-back, no bad audit. Since it last lost the right to merge alone. */
  merged: number;
  held: number;
  /** A cautious estimate of how often its merges hold (lower bound, 0–1); null before any merge. */
  holds: number | null;
  /** The largest change it merged that held, in lines; a bigger one asks. Null before its first. */
  maxLines: number | null;
  /** Folders where its merges have held; it merges alone only inside them. */
  proven: string[];
  /** Folders where a change of its went wrong and none has held since; it always asks there. */
  burned: string[];
  /** Share of its merges done alone that are pulled out for an audit; falls as `holds` rises. */
  auditPercent: number;
  /** New work it may start in a week: grows with merges that held. */
  weekCap: number;
  /** Refusals one step may take before the work stops and asks: from how many tries steps in this project usually need. */
  maxTries: number;
}

/** What the user says of a learned responsibility: keep it, pause it, or not this. */
export const ResponsibilityAnswer = z.enum(['keep', 'pause', 'decline']);
export type ResponsibilityAnswer = z.infer<typeof ResponsibilityAnswer>;

/** One thing the authority ladder did: proposed a raise, raised it, or dropped it. */
export interface LadderEvent {
  at: number;
  kind: 'proposed' | 'raised' | 'declined' | 'demoted';
  reason: string;
  /** The work that caused it. */
  workId?: string;
}

export interface Responsibility {
  id: string;
  projectId: string;
  slug: string;
  createdAt: number;
  /** A few words, and what should stay true, as the learner put it. */
  name: string;
  goal: string;
  /** Run once on a fresh checkout before the checks, e.g. `pnpm install --frozen-lockfile`. */
  setup?: string;
  probes: ResponsibilityProbe[];
  status: ResponsibilityStatus;
  /** Newest first. */
  learnedFrom: LearnedFrom[];
  replay: CheckReplay | null;
  /** `auto-if` once the user agreed to a raise; the host drops it back to `ask` at the first mistake. */
  merge: 'ask' | 'auto-if';
  /** After the last check: whether every probe passed; null before the first. */
  ok: boolean | null;
  lastCheckedAt: number | null;
  /** The commit of main the last check ran on: the next runs when main moves (or a day passes). */
  lastRef: string | null;
  /** The probes failing now, by name. */
  failing: string[];
  /** Set when its record is good enough to merge alone and the user hasn't answered. */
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
    /** Times it was sent to read a step, times it couldn't run, and why it last couldn't, while that is its latest run. */
    runs: number;
    failed: number;
    lastError: string | null;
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
  limits: EarnedLimits;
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
  /** Responsibilities it learned that wait for the user's keep or not. */
  learned: {
    responsibilityId: string;
    name: string;
    goal: string;
    from: string;
  }[];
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
