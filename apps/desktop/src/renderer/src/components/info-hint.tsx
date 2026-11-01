import type {ReactNode} from 'react';

import {InfoIcon} from '@/components/icons';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';

/** An info icon that shows supporting text on hover or focus, e.g. next to a section title. */
export function InfoHint({
  children,
  size = 14,
}: {
  children: ReactNode;
  size?: number;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label="More info"
        className="inline-flex shrink-0 cursor-help items-center justify-center rounded-full p-0.75 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
      >
        <InfoIcon size={size} />
      </TooltipTrigger>
      <TooltipContent>{children}</TooltipContent>
    </Tooltip>
  );
}
