import type {EarnedLimits} from '@n8n-loop/protocol/host-api/factory-responsibility';

/** What a change touched, recorded when it reached its PR: lines added and removed, and its files (outside `.factory/`). */
export interface ChangeSize {
  lines: number;
  files: string[];
}

/** What working out the limits needs of a piece of work; the host's stored work has all of it. */
export interface EarnWork {
  id: string;
  mergedAt: number | null;
  state: string;
  sentBack: number;
  regressed: boolean;
  audit?: 'pending' | 'ok' | 'bad' | null;
  changed?: ChangeSize | null;
  history: {tries?: number}[];
  source: {responsibilityId?: string | null; workId?: string | null} | null;
}

/** How sure the estimate has to be: one-sided 95%. */
const Z = 1.645;
const DEFAULT_TRIES = 5;

/**
 * A cautious estimate of a rate from `hits` of `n`: the lower end of the Wilson interval. Ten out of ten is 0.79, not
 * 1, and one bad in twenty pulls it well down; a record has to be long before it says much.
 */
export function lowerBound(hits: number, n: number): number | null {
  if (n === 0) return null;
  const p = hits / n;
  const z2 = Z * Z;

  return (
    (p + z2 / (2 * n) - Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) /
    (1 + z2 / n)
  );
}

/** `packages/host/src/x.ts` is `packages/host/`; `src/a.ts` is `src/`; a file at the top is `/`. */
export function folderOf(file: string): string {
  const parts = file.split('/');
  const keep = parts.slice(0, Math.min(2, parts.length - 1));

  return keep.length ? `${keep.join('/')}/` : '/';
}

/** A merge that didn't hold: a watch or check found a regression, the user sent it back, or an audit found it wrong. */
export function wentWrong(w: EarnWork, regressedIds: Set<string>): boolean {
  return (
    w.regressed || w.sentBack > 0 || w.audit === 'bad' || regressedIds.has(w.id)
  );
}

/**
 * What a responsibility may do alone, from its own merges, every time it's asked. Nothing is stored: the record is the
 * setting. Everything since its last merge that went wrong counts toward the right to merge alone, so one bad merge
 * starts that over; the folders it burned stay burned until a merge there holds.
 */
export function earn(
  responsibilityId: string,
  projectWork: readonly EarnWork[],
): EarnedLimits {
  const regressedIds = new Set(
    projectWork.flatMap(w => (w.source?.workId ? [w.source.workId] : [])),
  );

  // Merged and out of its watch: still watching is not yet shown to hold.
  const settled = projectWork
    .filter(
      w =>
        w.source?.responsibilityId === responsibilityId &&
        w.mergedAt !== null &&
        w.state !== 'watching',
    )
    .sort((a, b) => (a.mergedAt ?? 0) - (b.mergedAt ?? 0));

  const bad = settled.filter(w => wentWrong(w, regressedIds));
  const lastBad = bad.at(-1)?.mergedAt ?? -1;
  const since = settled.filter(w => (w.mergedAt ?? 0) > lastBad);
  const held = since.filter(w => !wentWrong(w, regressedIds));
  const holds = lowerBound(held.length, since.length);

  const sized = held.flatMap(w => (w.changed ? [w.changed] : []));

  const proven = [...new Set(sized.flatMap(c => c.files.map(folderOf)))].sort();

  // A folder stays burned until a merge that touched it held after the last one there that went wrong.
  const lastBurn = new Map<string, number>();
  for (const w of bad)
    for (const f of w.changed?.files ?? [])
      lastBurn.set(folderOf(f), w.mergedAt ?? 0);

  const lastHeld = new Map<string, number>();
  for (const w of settled.filter(x => !wentWrong(x, regressedIds)))
    for (const f of w.changed?.files ?? [])
      lastHeld.set(folderOf(f), w.mergedAt ?? 0);

  const burned = [...lastBurn]
    .filter(([dir, at]) => (lastHeld.get(dir) ?? -1) <= at)
    .map(([dir]) => dir)
    .sort();

  const allHeld = settled.length - bad.length;

  return {
    merged: since.length,
    held: held.length,
    holds,
    maxLines: sized.length ? Math.max(...sized.map(c => c.lines)) : null,
    proven: proven.filter(d => !burned.includes(d)),
    burned,
    // As sure as the record is, no surer: at 0.9 holding, one in five is still audited.
    auditPercent:
      holds === null
        ? 100
        : Math.min(100, Math.max(10, Math.round((1 - holds) * 200))),
    weekCap: Math.min(30, 2 + allHeld),
    maxTries: triesBudget(projectWork),
  };
}

/**
 * How many refusals a step may take before it stops and asks: a little above what steps in this project have needed
 * when they went on to merge. Five until there are enough to say.
 */
export function triesBudget(projectWork: readonly EarnWork[]): number {
  const tries = projectWork
    .filter(w => w.mergedAt !== null)
    .flatMap(w => w.history.map(h => h.tries ?? 0))
    .sort((a, b) => a - b);

  if (tries.length < 10) return DEFAULT_TRIES;
  const p90 = tries[Math.floor(tries.length * 0.9)] ?? 0;

  return Math.min(10, Math.max(3, p90 + 2));
}
