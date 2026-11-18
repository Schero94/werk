import {
  QUESTIONED_STEPS,
  type FactoryQuestion,
  type FactoryQuestionerRun,
  type FactorySource,
  type FactoryStepRecord,
} from '@n8n-loop/protocol/host-api/factory';
import type {FactoryStats} from '@n8n-loop/protocol/host-api/factory-responsibility';

/** What the numbers need of a piece of work; the host's stored work has all of it. */
export interface StatWork {
  id: string;
  mergedAt: number | null;
  history: FactoryStepRecord[];
  sentBack: number;
  touches: number;
  source: FactorySource | null;
  autoMerged?: boolean;
  audit?: 'pending' | 'ok' | 'bad' | null;
  questions?: FactoryQuestion[];
  questionerRuns?: FactoryQuestionerRun[];
  regressed?: boolean;
}

/** `claude-sonnet-5-5` and `Claude Opus` are one family: the first word of the name. */
export function modelFamily(name: string | null | undefined): string | null {
  const first = name?.toLowerCase().match(/[a-z]+/)?.[0];

  return first ?? null;
}

const CONFIDENCE = ['low', 'medium', 'high'] as const;

/**
 * How far to trust the factory, from what it recorded. Merged work is what counts; the question is how many times it
 * needed you, and whether what it said about itself held.
 */
export function computeStats(work: StatWork[]): FactoryStats {
  const merged = work.filter(w => w.mergedAt !== null);
  const regressed = new Set(
    work.flatMap(w => (w.source?.workId ? [w.source.workId] : [])),
  );

  const builds = (w: StatWork) =>
    w.history.filter(h => h.step === 'build').length;

  const verified = (w: StatWork) =>
    w.history.find(h => h.step === 'verify')?.confidence;

  const calibration = CONFIDENCE.map(confidence => {
    const of = merged.filter(w => verified(w) === confidence);

    return {
      confidence,
      merged: of.length,
      regressed: of.filter(w => regressed.has(w.id)).length,
    };
  });

  // A questioner missed when work it passed with nothing changed was later sent back or regressed.
  const questioners = QUESTIONED_STEPS.map(step => {
    const asked = work.flatMap(w =>
      (w.questions ?? []).filter(q => q.step === step),
    );

    const rounds = work.filter(w =>
      (w.questions ?? []).some(q => q.step === step),
    );

    const wrong = (w: StatWork) =>
      w.sentBack > 0 || !!w.regressed || regressed.has(w.id);

    const overruled = work.flatMap(w =>
      (w.questions ?? [])
        .filter(q => q.step === step && q.status === 'overruled')
        .map(() => w),
    );

    const runs = work
      .flatMap(w => w.questionerRuns ?? [])
      .filter(r => r.step === step);

    const failed = runs.filter(r => r.outcome === 'failed');

    return {
      step,
      runs: runs.length,
      failed: failed.length,
      lastError:
        failed.sort((a, b) => b.at - a.at).find(r => r.error)?.error ?? null,
      followUps: asked.reduce(
        (n, q) =>
          n + (q.turns ?? []).filter(t => t.from === 'questioner').length,
        0,
      ),
      overruled: overruled.length,
      overruledWrong: overruled.filter(wrong).length,
      overclaimed: asked.filter(q => q.claimedChanged && !q.changed).length,
      rounds: rounds.length,
      asked: asked.length,
      changed: asked.filter(q => q.changed).length,
      missed: work.filter(
        w =>
          (w.sentBack > 0 || w.regressed || regressed.has(w.id)) &&
          !(w.questions ?? []).some(q => q.step === step && q.changed),
      ).length,
    };
  });

  return {
    questioners,
    merged: merged.length,
    firstTime: merged.filter(
      w => w.sentBack === 0 && builds(w) <= 1 && w.history.every(h => !h.tries),
    ).length,
    sentBack: work.reduce((n, w) => n + w.sentBack, 0),
    touches: work.reduce((n, w) => n + w.touches, 0),
    regressions: merged.filter(w => regressed.has(w.id)).length,
    autoMerged: merged.filter(w => w.autoMerged).length,
    audits: {
      pending: work.filter(w => w.audit === 'pending').length,
      ok: work.filter(w => w.audit === 'ok').length,
      bad: work.filter(w => w.audit === 'bad').length,
    },
    selfVerified: merged.filter(w => {
      const build = modelFamily(w.history.find(h => h.step === 'build')?.model);
      const verify = modelFamily(
        w.history.find(h => h.step === 'verify')?.model,
      );

      return !!build && build === verify;
    }).length,
    calibration,
  };
}
