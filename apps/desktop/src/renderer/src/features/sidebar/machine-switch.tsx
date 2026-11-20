import type {Placement, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {CloudIcon, LaptopIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {cn} from '@/lib/utils';

/** The most urgent thing a hidden machine's threads need, as a dot, so switching away never hides a waiting thread. */
export function sideNeed(threads: ThreadSummary[]) {
  if (threads.some(t => t.status === 'waiting'))
    return {
      dot: 'bg-attention shadow-[0_0_0_1.5px_var(--color-canvas)]',
      text: 'a thread needs approval',
    };
  if (threads.some(t => t.status === 'running'))
    return {
      dot: 'bg-muted-ink shadow-[0_0_0_1.5px_var(--color-canvas)]',
      text: 'a thread is running',
    };
  if (threads.some(t => t.interrupted))
    return {
      dot: 'bg-danger shadow-[0_0_0_1.5px_var(--color-canvas)]',
      text: 'a thread was interrupted',
    };
  if (threads.some(t => t.unread))
    return {
      dot: 'bg-unread shadow-[0_0_0_1.5px_var(--color-canvas)]',
      text: 'a thread finished, not read yet',
    };

  return null;
}

/** The thread behind sideNeed's dot: the one to open when it's clicked. */
export function neediest(threads: ThreadSummary[]): ThreadSummary | null {
  return (
    threads.find(t => t.status === 'waiting') ??
    threads.find(t => t.status === 'running') ??
    threads.find(t => t.interrupted) ??
    threads.find(t => t.unread) ??
    null
  );
}

/**
 * Switches a project between this computer's places and Cloud's: two icons in the project's row, the one shown in
 * ink. It sits at the row's right edge; the row's hover actions appear to its left.
 */
export function MachineSwitch({
  value,
  onChange,
  threads,
}: {
  value: Placement;
  onChange: (side: Placement) => void;
  /** The project's threads, for the other side's dot. */
  threads: ThreadSummary[];
}): ReactNode {
  return (
    <span
      role="tablist"
      aria-label="Machine"
      className="flex shrink-0 items-center gap-px"
    >
      {(['local', 'cloud'] as const).map(side => {
        const Icon = side === 'local' ? LaptopIcon : CloudIcon;
        const name = side === 'local' ? 'Local' : 'Cloud';
        const on = value === side;
        const need = on
          ? null
          : sideNeed(
              threads.filter(t =>
                side === 'cloud'
                  ? t.placement === 'cloud'
                  : t.placement !== 'cloud',
              ),
            );

        // Cloud is coming soon: its icon is disabled and says so on hover.
        if (side === 'cloud')
          return (
            <Tooltip key={side}>
              <TooltipTrigger render={<span className="flex shrink-0" />}>
                <button
                  type="button"
                  role="tab"
                  aria-selected={false}
                  aria-disabled
                  disabled
                  aria-label="Cloud, coming soon"
                  onPointerDown={e => e.stopPropagation()}
                  className="relative flex size-5 cursor-not-allowed items-center justify-center rounded-(--radius-xs) text-muted-soft opacity-40"
                >
                  <Icon size={12} />
                </button>
              </TooltipTrigger>
              <TooltipContent>Coming soon</TooltipContent>
            </Tooltip>
          );

        return (
          <button
            key={side}
            type="button"
            role="tab"
            aria-selected={on}
            title={need ? `Show ${name}: ${need.text}` : `Show ${name}`}
            aria-label={need ? `${name}, ${need.text}` : name}
            // The row folds the project on click; the switch shouldn't.
            onClick={e => {
              e.stopPropagation();
              onChange(side);
            }}
            onPointerDown={e => e.stopPropagation()}
            className={cn(
              'relative flex size-5 cursor-pointer items-center justify-center rounded-(--radius-xs) transition-colors duration-(--duration-fast)',
              on
                ? 'bg-hairline-soft text-ink'
                : 'text-muted-soft hover:bg-hairline-soft hover:text-ink',
            )}
          >
            <Icon size={12} />
            {need && (
              <span
                className={cn(
                  'absolute top-0.5 right-0.5 size-1.5 rounded-full',
                  need.dot,
                )}
              />
            )}
          </button>
        );
      })}
    </span>
  );
}
