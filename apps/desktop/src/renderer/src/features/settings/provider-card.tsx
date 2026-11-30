import type {ReactNode} from 'react';

import {Badge} from '@/components/ui/badge';
import {cn} from '@/lib/utils';

import {ProviderAvatar} from './provider-avatar';

/** A provider in the Models grid: its logo and action on top, then its name and a detail line. */
export function ProviderCard({
  providerId,
  name,
  detail,
  action,
  onOpen,
  selected,
  recommended,
  quiet,
  disabled,
}: {
  providerId: string;
  name: string;
  detail: ReactNode;
  action?: ReactNode;
  onOpen?: () => void;
  /** Marks the card as the current choice, for pickers like onboarding. */
  selected?: boolean;
  /** Marks the card as the suggested choice, with a line under its detail. */
  recommended?: boolean;
  /** Greys the card out until pointed at, so a recommended one beside it stands out. */
  quiet?: boolean;
  disabled?: boolean;
}) {
  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        <ProviderAvatar providerId={providerId} name={name} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="truncate type-small font-medium text-ink">
            {name}
          </span>
          {recommended && (
            <Badge
              variant="outline"
              className="h-[19px] rounded-full border-hairline bg-ink/8 px-2 text-[11px] font-medium text-ink"
            >
              Recommended
            </Badge>
          )}
        </span>
        <span className="truncate type-caption text-muted-ink">{detail}</span>
      </span>
    </>
  );

  return (
    // Full height, so cards in a row line up when the recommended one has its extra line.
    <div
      className={cn(
        'relative h-full',
        quiet &&
          'opacity-60 grayscale transition-[opacity,filter] duration-(--duration-fast) hover:opacity-100 hover:grayscale-0 focus-within:opacity-100 focus-within:grayscale-0',
      )}
    >
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          disabled={disabled}
          aria-pressed={selected}
          className={cn(
            'flex h-full w-full flex-col gap-3 rounded-(--radius-card) border p-3.5 text-left transition-colors duration-(--duration-fast) focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default',
            selected
              ? 'border-ink bg-selected'
              : cn(
                  recommended ? 'border-hairline-strong' : 'border-hairline',
                  'hover:border-hairline-strong hover:bg-floor-hover disabled:opacity-50',
                ),
          )}
        >
          {body}
        </button>
      ) : (
        <div
          className={cn(
            'flex h-full flex-col gap-3 rounded-(--radius-card) border p-3.5',
            recommended ? 'border-hairline-strong' : 'border-hairline',
          )}
        >
          {body}
        </div>
      )}
      {action && (
        <span className={cn('absolute top-3.5 right-3.5 flex items-center')}>
          {action}
        </span>
      )}
    </div>
  );
}
