import type {ReactNode} from 'react';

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
  disabled,
}: {
  providerId: string;
  name: string;
  detail: ReactNode;
  action?: ReactNode;
  onOpen?: () => void;
  /** Marks the card as the current choice, for pickers like onboarding. */
  selected?: boolean;
  disabled?: boolean;
}) {
  const body = (
    <>
      <span className="flex items-start justify-between gap-2">
        <ProviderAvatar providerId={providerId} name={name} />
      </span>
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate type-small font-medium text-ink">{name}</span>
        <span className="truncate type-caption text-muted-ink">{detail}</span>
      </span>
    </>
  );

  return (
    <div className="relative">
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          disabled={disabled}
          aria-pressed={selected}
          className={cn(
            'flex w-full flex-col gap-3 rounded-(--radius-card) border p-3.5 text-left transition-colors duration-(--duration-fast) focus-visible:outline-2 focus-visible:outline-ring disabled:cursor-default',
            selected
              ? 'border-ink bg-surface-soft'
              : 'border-hairline hover:border-hairline-strong hover:bg-surface-soft disabled:opacity-50',
          )}
        >
          {body}
        </button>
      ) : (
        <div className="flex flex-col gap-3 rounded-(--radius-card) border border-hairline p-3.5">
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
