import type {ReactNode} from 'react';

import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {usdCents} from '@/lib/cost';
import {cn} from '@/lib/utils';

/** A dollar amount rounded to cents, explained by a tooltip on hover. */
export function CostTag({
  usd,
  children,
  className,
  onClick,
}: {
  usd: number;
  children: ReactNode;
  className?: string;
  /** Makes the amount a button, e.g. to open the cost breakdown. */
  onClick?: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={onClick ? <button type="button" /> : <span />}
        className={cn(
          'tabular-nums',
          onClick
            ? 'cursor-pointer transition-[color] duration-(--duration-fast) ease-(--ease-out) hover:text-ink hover:underline'
            : 'cursor-default',
          className,
        )}
        onClick={
          onClick &&
          (e => {
            // Inside a <summary>, the click shouldn't also toggle it.
            e.preventDefault();
            e.stopPropagation();
            onClick();
          })
        }
      >
        {usdCents(usd)}
      </TooltipTrigger>
      <TooltipContent>{children}</TooltipContent>
    </Tooltip>
  );
}
