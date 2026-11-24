import type {ComponentProps} from 'react';

import {cn} from '@/lib/utils';

/** A row in a SettingsCard; consecutive rows are separated by hairlines. */
function ItemRow({className, ...props}: ComponentProps<'div'>) {
  return (
    <div
      data-slot="item-row"
      className={cn(
        'flex flex-col gap-3 px-4 py-3 transition-[background-color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover [&+&]:border-t [&+&]:border-hairline-soft',
        className,
      )}
      {...props}
    />
  );
}

/** The always-visible line of a row: icon, text, then controls. */
function ItemMain({className, ...props}: ComponentProps<'div'>) {
  return (
    <div className={cn('flex items-center gap-3', className)} {...props} />
  );
}

function ItemText({className, ...props}: ComponentProps<'span'>) {
  return (
    <span
      className={cn('flex min-w-0 flex-1 flex-col gap-px', className)}
      {...props}
    />
  );
}

function ItemName({className, ...props}: ComponentProps<'span'>) {
  return (
    <span
      className={cn('truncate type-small font-semibold text-ink', className)}
      {...props}
    />
  );
}

function ItemDetail({className, ...props}: ComponentProps<'span'>) {
  return (
    <span
      className={cn(
        'truncate type-caption text-muted-ink [--text-caption-size:11px]',
        className,
      )}
      {...props}
    />
  );
}

/** A 36px tile at the start of a row, holding an icon or a monogram. */
function ItemIcon({className, ...props}: ComponentProps<'span'>) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-(--radius-control) bg-surface-card text-muted-ink',
        className,
      )}
      {...props}
    />
  );
}

export {ItemDetail, ItemIcon, ItemMain, ItemName, ItemRow, ItemText};
