import type {CSSProperties} from 'react';

import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {usdCents} from '@/lib/cost';
import {cn} from '@/lib/utils';

import {type DayTotal, dayLabel, shortDate} from './aggregate';

/** A round number at or above `n` for the chart's top line, so its label reads cleanly: $0.50, $2, $15. */
function niceCeiling(n: number): number {
  if (n <= 0) return 1;
  const exp = 10 ** Math.floor(Math.log10(n));
  const step = [1, 2, 2.5, 5, 10].find(s => s * exp >= n)!;

  return step * exp;
}

function barStyle(cost: number, max: number, index: number): CSSProperties {
  return {
    height: cost > 0 ? `max(3px, ${(cost / max) * 100}%)` : undefined,
    animationDelay: `${index * 14}ms`,
  };
}

const BAR =
  'w-full origin-bottom animate-[bar-grow_520ms_var(--ease-out)_both] rounded-t-[3px] rounded-b-[1px]';

/** Days with no spend get a short stub so the rhythm of the chart stays visible. */
const STUB = 'h-[2px] bg-hairline';

/** A small, quiet strip of daily spend, the last day (today) picked out. */
export function MiniSpendChart({
  totals,
  className,
}: {
  totals: DayTotal[];
  className?: string;
}) {
  const max = Math.max(...totals.map(t => t.cost), Number.EPSILON);

  return (
    <div className={cn('flex h-8 items-end gap-[2px]', className)} aria-hidden>
      {totals.map((t, i) => {
        const today = i === totals.length - 1;

        return (
          <div key={t.day} className="flex h-full min-w-0 flex-1 items-end">
            <div
              className={cn(
                BAR,
                t.cost > 0 ? (today ? 'bg-accent-3' : 'bg-accent-3/55') : STUB,
                today &&
                  t.cost > 0 &&
                  'shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--color-ink)_14%,transparent)]',
              )}
              style={barStyle(t.cost, max, i)}
            />
          </div>
        );
      })}
    </div>
  );
}

/** Daily spend as columns over a light grid. Clicking a day selects it; clicking it again clears the selection. */
export function SpendChart({
  totals,
  selected,
  onSelect,
}: {
  totals: DayTotal[];
  selected: string | null;
  onSelect: (day: string | null) => void;
}) {
  const top = niceCeiling(Math.max(...totals.map(t => t.cost), 0));
  const dense = totals.length > 45;
  const mid = totals[Math.floor((totals.length - 1) / 2)];

  return (
    <div className="flex flex-col gap-2">
      <div className="relative h-44">
        {/* Grid: the top value, halfway, and the baseline. */}
        {[1, 0.5].map(f => (
          <div
            key={f}
            className="pointer-events-none absolute inset-x-0 flex h-0 items-center gap-2"
            style={{bottom: `${f * 100}%`}}
          >
            <span className="h-px flex-1 border-hairline-soft border-t border-dashed" />
            <span className="w-11 shrink-0 translate-y-[-1px] text-right type-caption text-muted-soft tabular-nums">
              {usdCents(top * f)}
            </span>
          </div>
        ))}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 mr-[52px] h-px bg-hairline" />

        <div
          className={cn(
            'absolute inset-0 mr-[52px] flex items-end',
            dense ? 'gap-px' : 'gap-[3px]',
          )}
        >
          {totals.map((t, i) => {
            const today = i === totals.length - 1;
            const isSelected = selected === t.day;
            const dimmed = selected !== null && !isSelected;

            return (
              <Tooltip key={t.day}>
                <TooltipTrigger
                  render={<button type="button" />}
                  className="group/bar flex h-full min-w-0 flex-1 cursor-pointer items-end rounded-t-[4px] outline-none focus-visible:bg-hairline-soft/60"
                  aria-label={`${dayLabel(t.day)}: ${usdCents(t.cost)}`}
                  aria-pressed={isSelected}
                  onClick={() => onSelect(isSelected ? null : t.day)}
                >
                  <div
                    className={cn(
                      BAR,
                      'transition-[background-color,opacity] duration-(--duration-fast) ease-(--ease-out)',
                      t.cost > 0
                        ? isSelected
                          ? 'bg-ink'
                          : today
                            ? 'bg-accent-3 group-hover/bar:bg-[color-mix(in_oklab,var(--color-accent-3),var(--color-ink)_18%)]'
                            : 'bg-accent-3/60 group-hover/bar:bg-accent-3'
                        : cn(STUB, 'group-hover/bar:bg-hairline-strong/40'),
                      dimmed && 'opacity-45',
                    )}
                    style={barStyle(t.cost, top, i)}
                  />
                </TooltipTrigger>
                <TooltipContent>
                  <span className="font-medium tabular-nums">
                    {usdCents(t.cost)}
                  </span>
                  <span className="opacity-70">
                    {dayLabel(t.day)}
                    {t.calls > 0 &&
                      ` · ${t.calls} ${t.calls === 1 ? 'call' : 'calls'}`}
                  </span>
                </TooltipContent>
              </Tooltip>
            );
          })}
        </div>
      </div>
      <div className="mr-[52px] flex justify-between type-caption text-muted-soft tabular-nums">
        <span>{totals[0] && shortDate(totals[0].day)}</span>
        {mid && totals.length > 2 && <span>{shortDate(mid.day)}</span>}
        <span>Today</span>
      </div>
    </div>
  );
}
