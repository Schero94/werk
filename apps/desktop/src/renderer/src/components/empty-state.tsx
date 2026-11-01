import type {ComponentProps, ReactNode} from 'react';

import {Mascot} from '@/components/mascot';
import {cn} from '@/lib/utils';

interface EmptyStateText {
  title: ReactNode;
  detail: ReactNode;
}

interface EmptyStateParts extends EmptyStateText {
  icon: ReactNode;
}

const emptyStateClass =
  'flex w-full items-center gap-3 p-4 text-left transition-[background-color] duration-(--duration-fast) ease-(--ease-out)';

function EmptyStateText({title, detail}: EmptyStateText) {
  return (
    <span className="flex flex-col gap-0.5">
      <span className="type-small font-semibold text-ink">{title}</span>
      <span className="type-caption text-muted-ink">{detail}</span>
    </span>
  );
}

/** The placeholder row of an empty SettingsCard: a sleepy mascot, a title and a detail line. */
function EmptyState({
  title,
  detail,
  className,
  ...props
}: EmptyStateText & Omit<ComponentProps<'div'>, 'title'>) {
  return (
    <div className={cn(emptyStateClass, className)} {...props}>
      <span className="inline-flex size-9 shrink-0 items-center justify-center">
        <Mascot size={36} expression="sleepy" animated={false} />
      </span>
      <EmptyStateText title={title} detail={detail} />
    </div>
  );
}

/** An EmptyState that starts the first add: a dashed tile with the add icon instead of the mascot. */
function EmptyStateButton({
  icon,
  title,
  detail,
  className,
  type = 'button',
  ...props
}: EmptyStateParts & Omit<ComponentProps<'button'>, 'title'>) {
  return (
    <button
      type={type}
      className={cn(
        emptyStateClass,
        'cursor-pointer hover:bg-surface',
        className,
      )}
      {...props}
    >
      <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-(--radius-control) border border-dashed border-muted-soft text-ink">
        {icon}
      </span>
      <EmptyStateText title={title} detail={detail} />
    </button>
  );
}

export {EmptyState, EmptyStateButton};
