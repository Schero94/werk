import type {ComponentProps} from 'react';

import {Card} from '@/components/ui/card';
import {cn} from '@/lib/utils';

function SettingsGroup({className, ...props}: ComponentProps<'section'>) {
  return (
    <section
      className={cn('flex flex-col gap-2 [&+&]:mt-3', className)}
      {...props}
    />
  );
}

/** The title row: the title, then hints, counts and actions. */
function SettingsGroupHead({className, ...props}: ComponentProps<'div'>) {
  return (
    <div className={cn('flex items-center gap-2', className)} {...props} />
  );
}

function SettingsGroupTitle({className, ...props}: ComponentProps<'h2'>) {
  return (
    <h2
      className={cn('type-small font-semibold text-ink', className)}
      {...props}
    />
  );
}

function SettingsGroupHint({className, ...props}: ComponentProps<'p'>) {
  return (
    <p className={cn('type-caption text-muted-ink', className)} {...props} />
  );
}

/** A pill with the number of items in a group, placed after its title. */
function SettingsCount({className, ...props}: ComponentProps<'span'>) {
  return (
    <span
      className={cn(
        'inline-flex h-5 min-w-5 items-center justify-center rounded-(--radius-pill) bg-surface-card px-1.5 text-[11px] font-semibold text-body-strong',
        className,
      )}
      {...props}
    />
  );
}

/** One rounded card holding a group's rows edge to edge. */
function SettingsCard({className, ...props}: ComponentProps<typeof Card>) {
  return (
    <Card
      className={cn('gap-0 py-0 [--card-spacing:0px]', className)}
      {...props}
    />
  );
}

export {
  SettingsCard,
  SettingsCount,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupHint,
  SettingsGroupTitle,
};
