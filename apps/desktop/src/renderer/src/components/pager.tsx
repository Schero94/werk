import {useState} from 'react';

import {ChevronLeftIcon, ChevronRightIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';

/** A page of `items`, clamped so removing the last item of the last page doesn't leave an empty one. */
export function usePage<T>(items: readonly T[], size: number) {
  const [page, setPage] = useState(0);
  const count = Math.max(1, Math.ceil(items.length / size));
  const current = Math.min(page, count - 1);
  const start = current * size;
  const visible = items.slice(start, start + size);

  return {
    visible,
    pager: {
      start,
      shown: visible.length,
      total: items.length,
      current,
      count,
      onPage: setPage,
    },
    reset: () => setPage(0),
  };
}

const ARROW =
  'cursor-pointer transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-surface-card hover:text-ink disabled:cursor-default';

/**
 * "1–10 of 15" with previous and next arrows. Nothing when everything fits on one page, unless `always`: then it shows
 * whenever there's anything, its arrows disabled.
 */
export function Pager({
  start,
  shown,
  total,
  current,
  count,
  onPage,
  always = false,
}: ReturnType<typeof usePage>['pager'] & {always?: boolean}) {
  if (always ? total === 0 : count <= 1) return null;

  return (
    <div className="flex items-center justify-end gap-1">
      <span className="mr-2 type-caption text-muted-ink tabular-nums">
        {start + 1}–{start + shown} of {total}
      </span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={ARROW}
        title="Previous page"
        aria-label="Previous page"
        disabled={current === 0}
        onClick={() => onPage(current - 1)}
      >
        <ChevronLeftIcon size={13} />
      </Button>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className={ARROW}
        title="Next page"
        aria-label="Next page"
        disabled={current === count - 1}
        onClick={() => onPage(current + 1)}
      >
        <ChevronRightIcon size={13} />
      </Button>
    </div>
  );
}
