import type {ComponentProps, ReactNode} from 'react';

import {Mascot} from '@/components/mascot';
import {cn} from '@/lib/utils';

interface EmptyStateText {
  title: ReactNode;
  detail: ReactNode;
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

export {EmptyState};
