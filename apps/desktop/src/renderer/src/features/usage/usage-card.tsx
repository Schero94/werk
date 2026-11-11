import {useMemo, useState} from 'react';

import {
  ChevronDownIcon,
  ChevronRightIcon,
  DollarIcon,
} from '@/components/icons';
import {usdCents} from '@/lib/cost';
import {cn} from '@/lib/utils';

import {dailyTotals, lastDays, type PricedEntry} from './aggregate';
import {MiniSpendChart} from './spend-chart';

const DAYS = 5;
const COLLAPSED_KEY = 'rokura.usageCard.collapsed';

/**
 * Today's spend and the last few days at a glance, at the bottom of the sidebar. Opens the usage page.
 * The user can fold it down to a small dollar button, which unfolds it again; the choice is remembered.
 */
export function UsageCard({
  entries,
  active,
  onOpen,
}: {
  entries: PricedEntry[] | null;
  active: boolean;
  onOpen: () => void;
}) {
  const totals = useMemo(
    () => dailyTotals(entries ?? [], lastDays(DAYS)),
    [entries],
  );

  const today = totals.at(-1)?.cost ?? 0;
  const recent = totals.reduce((n, t) => n + t.cost, 0);

  const [collapsed, setCollapsedState] = useState(
    () => localStorage.getItem(COLLAPSED_KEY) === '1',
  );

  const setCollapsed = (next: boolean) => {
    setCollapsedState(next);
    if (next) localStorage.setItem(COLLAPSED_KEY, '1');
    else localStorage.removeItem(COLLAPSED_KEY);
  };

  if (collapsed) {
    return (
      <button
        type="button"
        onClick={() => setCollapsed(false)}
        aria-label="Show usage"
        title={entries ? `Today: ${usdCents(today)}. Show usage` : 'Show usage'}
        className={cn(
          'flex size-8 cursor-pointer items-center justify-center rounded-(--radius-control) border border-hairline-soft bg-surface text-muted-soft',
          'transition-[color,border-color] duration-(--duration-fast) ease-(--ease-out)',
          'hover:border-hairline hover:text-ink focus-visible:outline-3 focus-visible:outline-focus-ring focus-visible:outline-solid',
        )}
      >
        <DollarIcon size={14} />
      </button>
    );
  }

  return (
    <div className="group/usage relative">
      <button
        type="button"
        onClick={onOpen}
        aria-current={active ? 'page' : undefined}
        title="Usage: what n8n Loop's model calls cost, day by day"
        className={cn(
          'flex w-full cursor-pointer items-end gap-3 rounded-(--radius-control) border border-hairline-soft bg-surface px-3 py-2.5 text-left',
          'transition-[background-color,border-color,box-shadow] duration-(--duration-fast) ease-(--ease-out)',
          'hover:border-hairline focus-visible:outline-3 focus-visible:outline-focus-ring focus-visible:outline-solid',
          active && 'border-hairline shadow-(--shadow-sm)',
        )}
      >
        <span className="flex min-w-0 shrink-0 flex-col gap-0.5">
          <span className="flex items-center gap-1 type-caption font-medium text-muted-soft">
            Today
            <ChevronRightIcon
              size={10}
              className="-translate-x-0.5 opacity-0 transition-[opacity,translate] duration-(--duration-fast) ease-(--ease-out) group-hover/usage:translate-x-0 group-hover/usage:opacity-100"
            />
          </span>
          <span className="type-body-strong text-ink tabular-nums">
            {entries ? usdCents(today) : '—'}
          </span>
          <span className="type-caption text-muted-soft tabular-nums">
            {entries ? `${usdCents(recent)} in ${DAYS}d` : 'Loading…'}
          </span>
        </span>
        {/* Mounted once data arrives, so the bars grow in with it. */}
        {entries ? (
          <MiniSpendChart totals={totals} className="min-w-0 flex-1" />
        ) : (
          <span className="h-8 flex-1" />
        )}
      </button>
      {/* A sibling, not inside the card's button: buttons can't nest. */}
      <button
        type="button"
        onClick={() => setCollapsed(true)}
        aria-label="Collapse usage"
        title="Collapse usage"
        className={cn(
          'absolute top-1.5 right-1.5 flex size-5 cursor-pointer items-center justify-center rounded-(--radius-control) text-muted-soft opacity-0',
          'transition-[opacity,color] duration-(--duration-fast) ease-(--ease-out)',
          'group-hover/usage:opacity-100 hover:text-ink focus-visible:opacity-100 focus-visible:outline-3 focus-visible:outline-focus-ring focus-visible:outline-solid',
        )}
      >
        <ChevronDownIcon size={12} />
      </button>
    </div>
  );
}
