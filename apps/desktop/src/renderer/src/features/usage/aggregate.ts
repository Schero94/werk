import type {UsageEntry, UsageReport} from '@n8n-loop/protocol/host-api/types';

/** A local calendar day as YYYY-MM-DD, matching the days in a usage report. */
function dayKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function dayDate(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);

  return new Date(y!, m! - 1, d!);
}

/** The last `n` days, oldest first, ending today. */
export function lastDays(n: number, today = new Date()): string[] {
  return Array.from({length: n}, (_, i) => {
    const d = new Date(
      today.getFullYear(),
      today.getMonth(),
      today.getDate() - (n - 1 - i),
    );

    return dayKey(d);
  });
}

/** "Today", "Yesterday", else e.g. "Mon, Jun 3". */
export function dayLabel(key: string, today = new Date()): string {
  const days = lastDays(2, today);
  if (key === days[1]) return 'Today';
  if (key === days[0]) return 'Yesterday';

  return dayDate(key).toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
}

/** e.g. "Jun 3". */
export function shortDate(key: string): string {
  return dayDate(key).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
  });
}

/** A usage report's entries: each already priced by the host when its calls ran, at their own model's rates. */
export type PricedEntry = UsageEntry;

export function priceEntries(report: UsageReport): PricedEntry[] {
  return report.entries;
}

/** Observational memory's work, and its upkeep: reviews, classifying, dreaming. */
export const isMemory = (e: Pick<UsageEntry, 'feature'>) =>
  e.feature.startsWith('memory.');

export interface DayTotal {
  day: string;
  cost: number;
  calls: number;
}

/** What each of `days` cost, in their order; days without calls cost 0. */
export function dailyTotals(
  entries: readonly PricedEntry[],
  days: readonly string[],
): DayTotal[] {
  const totals = new Map(days.map(day => [day, {day, cost: 0, calls: 0}]));

  for (const e of entries) {
    const t = totals.get(e.day);
    if (!t) continue;
    t.cost += e.cost?.total ?? 0;
    t.calls += e.calls;
  }

  return [...totals.values()];
}

export const COST_PARTS = [
  {key: 'input', label: 'Input', color: 'bg-[#a39d93] dark:bg-[#c9c4bb]'},
  {key: 'cacheRead', label: 'Cache reads', color: 'bg-[#3c8f55]'},
  {key: 'cacheWrite', label: 'Cache writes', color: 'bg-[#d98a3d]'},
  {key: 'output', label: 'Output', color: 'bg-[#3d86d9]'},
] as const;

type CostPart = (typeof COST_PARTS)[number]['key'];

export interface Slice {
  id: string;
  label: string;
  cost: number;
  calls: number;
}

export interface Breakdown {
  total: number;
  parts: Record<CostPart, number>;
  models: Slice[];
  projects: Slice[];
  threads: (Slice & {projectId: string})[];
  /** What memory's model calls cost (observing, reflecting, reviews, dreaming); part of the total. */
  memory: {cost: number; calls: number; parts: Record<CostPart, number>};
  calls: number;
  /** Calls on models without listed prices; their tokens aren't in the totals. */
  unpricedCalls: number;
  /** Calls stopped or failed before their provider said what they used; counted, but they add no cost. */
  unreportedCalls: number;
  /** Cache prices weren't listed for some calls, so their cached tokens count at the input rate. */
  estimated: boolean;
  /** Some calls were dated from their thread, having no recorded start time. */
  approximate: boolean;
}

/** Where the money went across `days`: by kind of token, model, project and thread, largest first. */
export function breakdown(
  entries: readonly PricedEntry[],
  days: ReadonlySet<string>,
  names: {project(id: string): string; thread(id: string): string},
): Breakdown {
  const result: Breakdown = {
    total: 0,
    parts: {input: 0, cacheRead: 0, cacheWrite: 0, output: 0},
    models: [],
    projects: [],
    threads: [],
    memory: {
      cost: 0,
      calls: 0,
      parts: {input: 0, cacheRead: 0, cacheWrite: 0, output: 0},
    },
    calls: 0,
    unpricedCalls: 0,
    unreportedCalls: 0,
    estimated: false,
    approximate: false,
  };

  const models = new Map<string, Slice>();
  const projects = new Map<string, Slice>();
  const threads = new Map<string, Slice & {projectId: string}>();

  const add = <S extends Slice>(
    map: Map<string, S>,
    make: () => S,
    id: string,
    cost: number,
    calls: number,
  ) => {
    const s = map.get(id) ?? make();
    s.cost += cost;
    s.calls += calls;
    map.set(id, s);
  };

  for (const e of entries) {
    if (!days.has(e.day)) continue;
    result.calls += e.calls;
    result.unreportedCalls += e.unreported;
    result.approximate ||= e.approximate;

    if (!e.cost) {
      result.unpricedCalls += e.calls - e.unreported;
      continue;
    }

    const cost = e.cost.total;
    result.total += cost;

    if (isMemory(e)) {
      result.memory.cost += cost;
      result.memory.calls += e.calls;
      for (const p of COST_PARTS) result.memory.parts[p.key] += e.cost[p.key];
    }

    result.estimated ||= e.cost.estimated;
    for (const p of COST_PARTS) result.parts[p.key] += e.cost[p.key];
    const model = e.modelName || 'Unknown model';
    add(
      models,
      () => ({id: model, label: model, cost: 0, calls: 0}),
      model,
      cost,
      e.calls,
    );

    // Work no project or thread owns (dreaming, memory upkeep) counts in the total and by model only.
    const projectId = e.projectId;
    const threadId = e.threadId;

    if (projectId)
      add(
        projects,
        () => ({
          id: projectId,
          label: names.project(projectId),
          cost: 0,
          calls: 0,
        }),
        projectId,
        cost,
        e.calls,
      );

    if (threadId)
      add(
        threads,
        () => ({
          id: threadId,
          label: names.thread(threadId),
          projectId: projectId ?? '',
          cost: 0,
          calls: 0,
        }),
        threadId,
        cost,
        e.calls,
      );
  }

  const byCost = (a: Slice, b: Slice) => b.cost - a.cost;
  result.models = [...models.values()].sort(byCost);
  result.projects = [...projects.values()].sort(byCost);
  result.threads = [...threads.values()].sort(byCost);

  return result;
}
