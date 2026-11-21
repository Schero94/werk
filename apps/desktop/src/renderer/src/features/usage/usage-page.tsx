import type {Workspace} from '@n8n-loop/protocol/host-api/types';
import {
  type ComponentProps,
  Fragment,
  type ReactNode,
  useMemo,
  useState,
} from 'react';

import {ChevronLeftIcon, ChevronRightIcon} from '@/components/icons';
import {Mascot} from '@/components/mascot';
import {
  Page,
  PageBody,
  PageDescription,
  PageHeader,
  PageTitle,
} from '@/components/page';
import {usd, usdCents} from '@/lib/cost';
import {cn} from '@/lib/utils';

import {
  type Breakdown,
  breakdown,
  COST_PARTS,
  dailyTotals,
  dayLabel,
  lastDays,
  type PricedEntry,
  type Slice,
} from './aggregate';
import {SpendChart} from './spend-chart';

const RANGES = [7, 30, 90] as const;
type Range = (typeof RANGES)[number];

/** Daily spend over a range, and where the money went: for the whole range, or the day picked on the chart. */
export function UsagePage({
  entries,
  error,
  workspace,
  onOpenThread,
}: {
  entries: PricedEntry[] | null;
  error: string | null;
  workspace: Workspace;
  onOpenThread: (threadId: string) => void;
}) {
  const [range, setRange] = useState<Range>(7);
  const [selected, setSelected] = useState<string | null>(null);
  const days = useMemo(() => lastDays(range), [range]);
  const totals = useMemo(
    () => dailyTotals(entries ?? [], days),
    [entries, days],
  );

  const recent = useMemo(
    () => dailyTotals(entries ?? [], lastDays(30)),
    [entries],
  );

  const sum = (n: number) => recent.slice(-n).reduce((s, t) => s + t.cost, 0);

  const names = useMemo(() => {
    const projects = new Map(workspace.projects.map(p => [p.id, p.name]));
    const threads = new Map(workspace.threads.map(t => [t.id, t]));

    return {
      // A deleted thread's spend stays in the ledger, under its old id.
      project: (id: string) => projects.get(id) ?? 'Deleted project',
      thread: (id: string) => {
        const t = threads.get(id);

        return t ? (t.title ?? 'Untitled thread') : 'Deleted thread';
      },
      /** When the thread was created; 0 for deleted threads, which sort last. */
      created: (id: string) => threads.get(id)?.createdAt ?? 0,
    };
  }, [workspace]);

  const scope = useMemo(
    () => new Set(selected ? [selected] : days),
    [selected, days],
  );

  const parts = useMemo(() => {
    const b = breakdown(entries ?? [], scope, names);
    // Threads read like the sidebar, newest first, so a recent thread is easy to find; ties go to the costlier one.
    const threads = [...b.threads].sort(
      (x, y) => names.created(y.id) - names.created(x.id) || y.cost - x.cost,
    );

    return {...b, threads};
  }, [entries, scope, names]);

  const pickRange = (r: Range) => {
    setRange(r);
    if (selected && !lastDays(r).includes(selected)) setSelected(null);
  };

  return (
    <Page wide>
      <PageBody>
        <PageHeader>
          <PageTitle>Usage</PageTitle>
          <PageDescription>
            What the agent's model calls cost, day by day. Pick a day to see
            where it went.
          </PageDescription>
        </PageHeader>

        {error ? (
          <p className="type-small text-error-ink">{error}</p>
        ) : !entries ? (
          <p className="type-small text-muted-ink">Loading…</p>
        ) : entries.length === 0 ? (
          <NoUsage />
        ) : (
          <>
            <Panel className="gap-6">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-wrap items-end gap-x-10 gap-y-3">
                  <div className="flex flex-col gap-1">
                    <span className="type-caption font-medium text-muted-ink">
                      Today
                    </span>
                    <span className="type-display text-ink tabular-nums [--text-display-size:34px]">
                      {usdCents(sum(1))}
                    </span>
                  </div>
                  <Figure label="Last 7 days" value={sum(7)} />
                  <Figure label="Last 30 days" value={sum(30)} />
                </div>
                <RangePicker value={range} onChange={pickRange} />
              </div>
              <SpendChart
                totals={totals}
                selected={selected}
                onSelect={setSelected}
              />
            </Panel>

            <BreakdownPanel
              title={selected ? dayLabel(selected) : `Last ${range} days`}
              parts={parts}
              onClear={selected ? () => setSelected(null) : undefined}
              projectName={names.project}
              onOpenThread={id => {
                if (id !== 'memory-dreaming') onOpenThread(id);
              }}
            />
          </>
        )}
      </PageBody>
    </Page>
  );
}

function Panel({className, ...props}: ComponentProps<'section'>) {
  return (
    <section
      className={cn(
        'flex flex-col rounded-[12px] border border-hairline bg-surface px-5 py-4',
        className,
      )}
      {...props}
    />
  );
}

function Figure({label, value}: {label: string; value: number}) {
  return (
    <div className="flex flex-col gap-1 pb-1">
      <span className="type-caption font-medium text-muted-ink">{label}</span>
      <span className="type-body-strong text-body-strong tabular-nums">
        {usdCents(value)}
      </span>
    </div>
  );
}

function RangePicker({
  value,
  onChange,
}: {
  value: Range;
  onChange: (r: Range) => void;
}) {
  return (
    <div className="flex rounded-(--radius-control) bg-surface-soft p-0.5 ring-1 ring-hairline-soft">
      {RANGES.map(r => (
        <button
          key={r}
          type="button"
          aria-pressed={value === r}
          title={`Last ${r} days`}
          onClick={() => onChange(r)}
          className={cn(
            'h-6 cursor-pointer rounded-[calc(var(--radius-control)-2px)] px-2.5 type-caption font-medium text-muted-ink tabular-nums',
            'transition-[background-color,color,box-shadow] duration-(--duration-fast) ease-(--ease-out) hover:text-ink',
            value === r &&
              'bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-hairline-soft',
          )}
        >
          {r}d
        </button>
      ))}
    </div>
  );
}

function BreakdownPanel({
  title,
  parts,
  onClear,
  projectName,
  onOpenThread,
}: {
  title: string;
  parts: Breakdown;
  /** Clears the picked day, back to the whole range. */
  onClear?: () => void;
  projectName: (id: string) => string;
  onOpenThread: (threadId: string) => void;
}) {
  // The agent's own calls, apart from observational memory's, which get a row of their own.
  const agentParts = Object.fromEntries(
    COST_PARTS.map(p => [
      p.key,
      parts.parts[p.key] - parts.memory.parts[p.key],
    ]),
  ) as Breakdown['parts'];

  const agentCost = parts.total - parts.memory.cost;
  const agentCalls = parts.calls - parts.memory.calls;
  // A dimension with one entry is a fact, not a ranking: name it next to the title instead of drawing a full bar.
  const lists = [
    {title: 'By model', slices: parts.models},
    {title: 'By project', slices: parts.projects},
  ].filter(l => l.slices.length > 1);

  const only = [parts.models, parts.projects].flatMap(s =>
    s.length === 1 ? [s[0]!.label] : [],
  );

  const manyProjects = parts.projects.length > 1;
  const notes = [
    parts.unpricedCalls > 0 &&
      `${parts.unpricedCalls} ${parts.unpricedCalls === 1 ? 'call' : 'calls'} ran on models without listed prices and aren't counted.`,
    parts.unreportedCalls > 0 &&
      `${parts.unreportedCalls} ${parts.unreportedCalls === 1 ? 'call was' : 'calls were'} stopped or failed before the provider said what ${parts.unreportedCalls === 1 ? 'it' : 'they'} used, so ${parts.unreportedCalls === 1 ? "it isn't" : "they aren't"} priced.`,
    parts.estimated &&
      'Some tokens have no listed price (cache tokens on some models, hour-long cache writes), so they’re counted at the nearest rate and the total is a lower bound.',
    parts.approximate &&
      'Calls from before n8n Loop recorded each one are priced at their thread’s model now, and may be dated by their thread.',
  ].filter(Boolean) as string[];

  const rise = 'animate-[rise-in_240ms_var(--ease-out)_both]';

  return (
    // Keyed by title so switching days remounts the cards: they replay the rise-in, a quiet cue that the numbers
    // changed, and their lists go back to the first page.
    <Fragment key={title}>
      <Panel className={cn(rise, 'gap-5')}>
        <div className="flex items-baseline justify-between gap-3">
          <div className="flex min-w-0 items-baseline gap-2">
            <h2 className="type-body-strong text-ink">Breakdown</h2>
            <span className="truncate type-small text-muted-ink">
              {title}
              {parts.calls > 0 && only.length > 0 && (
                <span className="text-muted-soft"> · {only.join(' · ')}</span>
              )}
            </span>
            {onClear && (
              <button
                type="button"
                onClick={onClear}
                className="cursor-pointer type-caption text-muted-ink underline-offset-2 hover:text-ink hover:underline"
              >
                Show all days
              </button>
            )}
          </div>
          <span
            className="shrink-0 type-body-strong text-ink tabular-nums"
            title={usd(parts.total)}
          >
            {parts.estimated ? '~' : ''}
            {usdCents(parts.total)}
          </span>
        </div>

        {parts.calls === 0 ? (
          <p className="type-small text-muted-ink">
            No model calls on this day.
          </p>
        ) : (
          parts.total > 0 &&
          (parts.memory.calls > 0 ? (
            // The agent's calls and observational memory's on one scale, so memory's share reads at a glance.
            <div className="flex flex-col gap-2.5">
              <CostRow
                label={`Agent · ${plural(agentCalls, 'call')}`}
                cost={agentCost}
                total={parts.total}
                title="The agent's own model calls, subagents, thread titles and reviews included"
              >
                <PartsBar parts={agentParts} total={agentCost} />
              </CostRow>
              <CostRow
                label={`Memory · ${plural(parts.memory.calls, 'call')}`}
                cost={parts.memory.cost}
                total={parts.total}
                title="Memory's own model calls: condensing long threads into observations, reviewing them, and tidying memory"
              >
                <div
                  className={cn(
                    'h-2 min-w-0.5 rounded-(--radius-pill) opacity-75',
                    MEMORY_COST_COLOR,
                  )}
                />
              </CostRow>
              <div className="pl-[192px]">
                <PartsLegend parts={agentParts} total={agentCost} />
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <PartsBar parts={agentParts} total={agentCost} />
              <PartsLegend parts={agentParts} total={agentCost} />
            </div>
          ))
        )}

        {notes.length > 0 && (
          <ul className="flex flex-col gap-0.5 border-hairline-soft border-t pt-3 type-caption text-muted-soft">
            {notes.map(n => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </Panel>

      {parts.calls > 0 && lists.length > 0 && (
        <div
          className={cn(
            'grid items-start gap-4',
            lists.length > 1 && 'md:grid-cols-2',
          )}
        >
          {lists.map(l => (
            <SliceList
              key={l.title}
              title={l.title}
              slices={l.slices}
              total={parts.total}
              pageSize={5}
              className={cn(rise, '[animation-delay:40ms]')}
            />
          ))}
        </div>
      )}

      {parts.calls > 0 && (
        <SliceList
          title="Threads"
          slices={parts.threads}
          total={parts.total}
          pageSize={8}
          detail={manyProjects ? s => projectName(s.projectId) : undefined}
          onOpen={onOpenThread}
          className={cn(rise, '[animation-delay:80ms]')}
        />
      )}
    </Fragment>
  );
}

/** Observational memory's calls in the cost rows; apart from the token colours, which it isn't one of. */
const MEMORY_COST_COLOR = 'bg-[#8a6fd1]';

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? '' : 's'}`;
}

/** A bar split by kind of token. */
function PartsBar({parts, total}: {parts: Breakdown['parts']; total: number}) {
  return (
    <div
      className="flex h-2 gap-px overflow-hidden rounded-(--radius-pill) bg-surface-card"
      aria-hidden
    >
      {COST_PARTS.filter(p => parts[p.key] > 0).map(p => (
        <div
          key={p.key}
          className={cn('h-full min-w-0.5 opacity-75', p.color)}
          style={{
            width: `${(parts[p.key] / Math.max(total, Number.EPSILON)) * 100}%`,
          }}
        />
      ))}
    </div>
  );
}

function PartsLegend({
  parts,
  total,
}: {
  parts: Breakdown['parts'];
  total: number;
}) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 type-caption text-muted-ink tabular-nums">
      {COST_PARTS.filter(p => parts[p.key] > 0).map(p => (
        <span key={p.key} className="inline-flex items-center gap-1.5">
          <span className={cn('size-1.5 rounded-full opacity-75', p.color)} />
          {p.label}
          <span className="text-body-strong" title={usd(parts[p.key])}>
            {usdCents(parts[p.key])}
          </span>
          <span className="text-muted-soft">
            {percent(parts[p.key], total)}
          </span>
        </span>
      ))}
    </div>
  );
}

/** One labelled row of the cost, its bar as wide as its share of `total`. */
function CostRow({
  label,
  cost,
  total,
  title,
  children,
}: {
  label: string;
  cost: number;
  total: number;
  title: string;
  children: ReactNode;
}) {
  return (
    <div
      className="grid grid-cols-[180px_1fr_120px] items-center gap-3 type-caption"
      title={title}
    >
      <span className="truncate text-muted-ink">{label}</span>
      <div className="flex">
        <div
          style={{width: `${(cost / Math.max(total, Number.EPSILON)) * 100}%`}}
        >
          {children}
        </div>
      </div>
      <span className="flex justify-end gap-1.5 tabular-nums">
        <span className="text-body-strong" title={usd(cost)}>
          {usdCents(cost)}
        </span>
        <span className="w-8 text-right text-muted-soft">
          {percent(cost, total)}
        </span>
      </span>
    </div>
  );
}

/** Whole percent of `total`, or "<1%" for a sliver that would otherwise read as nothing. */
function percent(part: number, total: number): string {
  if (total <= 0) return '0%';
  const p = (part / total) * 100;

  return p > 0 && p < 1 ? '<1%' : `${Math.round(p)}%`;
}

const ROW =
  'flex items-center gap-3 rounded-(--radius-sm) px-2 py-1.5 text-left transition-[background-color] duration-(--duration-fast) ease-(--ease-out)';

/**
 * A ranked list in its own card, as one aligned table: name, then a short bar and percent for its share of the total,
 * then the amount. Columns line up across rows so amounts can be compared down the right edge. Lists longer than
 * `pageSize` page through with the arrows in the card's header.
 */
function SliceList<S extends Slice>({
  title,
  slices,
  total,
  pageSize,
  detail,
  onOpen,
  className,
}: {
  title: string;
  slices: S[];
  total: number;
  pageSize: number;
  /** A muted label after the name, such as the thread's project. */
  detail?: (s: S) => string;
  onOpen?: (id: string) => void;
  className?: string;
}) {
  const [page, setPage] = useState(0);
  if (slices.length === 0) return null;
  const pages = Math.ceil(slices.length / pageSize);
  const current = Math.min(page, pages - 1);
  const start = current * pageSize;
  const visible = slices.slice(start, start + pageSize);
  // A short last page keeps its full height, so the card and anything below it don't jump while paging.
  const filler = pages > 1 ? pageSize - visible.length : 0;

  return (
    <Panel className={cn('min-w-0 gap-2', className)}>
      <div className="flex h-6 items-center justify-between gap-3">
        <h2 className="type-caption font-medium text-muted-ink">
          {title}
          <span className="ml-1.5 text-muted-soft tabular-nums">
            {slices.length}
          </span>
        </h2>
        {pages > 1 && (
          <Pager
            label={`${start + 1}–${start + visible.length} of ${slices.length}`}
            onPrev={current > 0 ? () => setPage(current - 1) : undefined}
            onNext={
              current < pages - 1 ? () => setPage(current + 1) : undefined
            }
          />
        )}
      </div>
      {/* Rows bleed into the padding so their text lines up with the heading while the hover fill has room. */}
      <div className="-mx-2 flex flex-col">
        {visible.map((s, i) => {
          const share = total > 0 ? s.cost / total : 0;
          const body: ReactNode = (
            <>
              <span className="min-w-0 flex-1 truncate type-small text-body-strong">
                {s.label}
              </span>
              {detail && (
                <span className="max-w-[30%] shrink-0 truncate type-caption text-muted-soft">
                  {detail(s)}
                </span>
              )}
              <span
                className="h-1.5 w-16 shrink-0 overflow-hidden rounded-(--radius-pill) bg-surface-card"
                aria-hidden
              >
                <span
                  className="block h-full min-w-px origin-left animate-[bar-grow-x_520ms_var(--ease-out)_both] rounded-(--radius-pill) bg-accent-3"
                  style={{
                    width: `${share * 100}%`,
                    animationDelay: `${Math.min(i, 12) * 30}ms`,
                  }}
                />
              </span>
              <span className="w-9 shrink-0 text-right type-caption text-muted-soft tabular-nums">
                {percent(s.cost, total)}
              </span>
              <span
                className="w-16 shrink-0 text-right type-small text-ink tabular-nums"
                title={usd(s.cost)}
              >
                {usdCents(s.cost)}
              </span>
            </>
          );

          const calls = `${s.calls} model ${s.calls === 1 ? 'call' : 'calls'}`;

          return onOpen ? (
            <button
              key={s.id}
              type="button"
              title={`${s.label}: ${calls}. Open the thread.`}
              onClick={() => onOpen(s.id)}
              className={cn(ROW, 'cursor-pointer hover:bg-floor-hover')}
            >
              {body}
            </button>
          ) : (
            <div key={s.id} title={calls} className={ROW}>
              {body}
            </div>
          );
        })}
        {Array.from({length: filler}, (_, i) => (
          // Placeholders have nothing else to key on.
          <div key={i} className={ROW} aria-hidden>
            <span className="type-small">&nbsp;</span>
          </div>
        ))}
      </div>
    </Panel>
  );
}

function Pager({
  label,
  onPrev,
  onNext,
}: {
  label: string;
  onPrev?: () => void;
  onNext?: () => void;
}) {
  const arrow =
    'grid size-6 cursor-pointer place-items-center rounded-(--radius-sm) text-muted-ink transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover hover:text-ink disabled:cursor-default disabled:text-muted-soft/50 disabled:hover:bg-transparent';

  return (
    <div className="flex items-center gap-1">
      <span className="mr-1 type-caption text-muted-soft tabular-nums">
        {label}
      </span>
      <button
        type="button"
        aria-label="Previous page"
        disabled={!onPrev}
        onClick={onPrev}
        className={arrow}
      >
        <ChevronLeftIcon size={12} />
      </button>
      <button
        type="button"
        aria-label="Next page"
        disabled={!onNext}
        onClick={onNext}
        className={arrow}
      >
        <ChevronRightIcon size={12} />
      </button>
    </div>
  );
}

function NoUsage() {
  return (
    <div className="flex flex-col items-center gap-3 py-16 text-center">
      <Mascot size={56} />
      <p className="type-body-strong text-ink">Nothing spent yet</p>
      <p className="max-w-[340px] type-small text-muted-ink">
        Once the agent answers a message, what it cost shows up here, day by
        day.
      </p>
    </div>
  );
}
