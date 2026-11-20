import {ChevronLeftIcon, ChevronRightIcon} from '@/components/icons';
import {Button} from '@/components/ui/button';

import type {usePage} from './use-page';

const ARROW =
  'cursor-pointer transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover hover:text-ink disabled:cursor-default';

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
