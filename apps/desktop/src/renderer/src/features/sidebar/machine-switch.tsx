import type {Placement, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {CloudIcon, LaptopIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {cn} from '@/lib/utils';

import {sideNeed} from './thread-needs';

/**
 * Switches a project between this computer's places and Cloud's: two icons beside the Worktrees heading, the one
 * shown in ink. Shown only while the `cloud` feature flag is on.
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
              <span className={cn('absolute top-0.5 right-0.5', need.dot)} />
            )}
          </button>
        );
      })}
    </span>
  );
}
