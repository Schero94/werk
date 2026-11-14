import type {ComponentProps, ReactNode} from 'react';

import {ChevronRightIcon} from '@/components/icons';
import {cn} from '@/lib/utils';

/**
 * Settings pages share one look: a small title and description per section, then a soft card whose rows put a
 * label and description on the left and one control on the right, separated by inset hairlines.
 */
function SettingsGroup({className, ...props}: ComponentProps<'section'>) {
  return (
    <section
      className={cn('flex flex-col gap-3 [&+&]:mt-5', className)}
      {...props}
    />
  );
}

/** The title row: the title (and hint), then actions pushed to the right. */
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
    <p className={cn('type-small text-muted-ink', className)} {...props} />
  );
}

/** The number of items in a group, placed after its title. */
function SettingsCount({className, ...props}: ComponentProps<'span'>) {
  return (
    <span
      className={cn('type-small text-muted-ink tabular-nums', className)}
      {...props}
    />
  );
}

/** A soft card holding a group's rows; rows inside are inset, with hairlines between them. */
function SettingsCard({className, ...props}: ComponentProps<'div'>) {
  return (
    <div
      data-slot="settings-card"
      className={cn(
        'flex flex-col rounded-(--radius-card) border border-hairline px-5',
        // ItemRows (MCP servers, skills) follow the card's inset instead of their own padding.
        '[&>[data-slot=item-row]]:px-0 [&>[data-slot=item-row]]:py-4 [&>[data-slot=item-row]]:hover:bg-transparent',
        '[&>[data-slot=item-row]+[data-slot=item-row]]:border-t [&>[data-slot=item-row]+[data-slot=item-row]]:border-hairline-soft',
        className,
      )}
      {...props}
    />
  );
}

/** One setting: what it is on the left, its control on the right. */
function SettingsRow({
  title,
  description,
  icon,
  children,
  className,
  ...props
}: Omit<ComponentProps<'div'>, 'title'> & {
  title: ReactNode;
  description?: ReactNode;
  /** Shown before the title, e.g. a logo. */
  icon?: ReactNode;
}) {
  return (
    <div
      className={cn(
        'flex min-h-16 items-center gap-6 py-4 [&+&]:border-t [&+&]:border-hairline-soft',
        className,
      )}
      {...props}
    >
      {icon && <div className="-mr-3 flex shrink-0">{icon}</div>}
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <div className="type-small font-medium text-ink">{title}</div>
        {description && (
          <div className="type-small text-pretty text-muted-ink">
            {description}
          </div>
        )}
      </div>
      {children && (
        <div className="flex shrink-0 items-center gap-2">{children}</div>
      )}
    </div>
  );
}

/** A settings page's title and description, with breadcrumbs above when it sits under another page. */
function SettingsHeader({
  title,
  description,
  crumbs,
  children,
}: {
  title: ReactNode;
  description?: ReactNode;
  crumbs?: {label: string; onClick?: () => void}[];
  children?: ReactNode;
}) {
  return (
    <header className="mb-3 flex flex-col gap-5">
      {crumbs && (
        <nav className="flex items-center gap-1.5 type-small text-muted-ink">
          {crumbs.map((c, i) => (
            <span key={c.label} className="flex items-center gap-1.5">
              {i > 0 && <ChevronRightIcon size={12} />}
              {c.onClick ? (
                <button
                  type="button"
                  onClick={c.onClick}
                  className="hover:text-ink"
                >
                  {c.label}
                </button>
              ) : (
                <span className="text-body-strong">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}
      <div className="flex items-center gap-3">
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <h1 className="type-body-strong text-ink">{title}</h1>
          {description && (
            <p className="type-small text-muted-ink">{description}</p>
          )}
        </div>
        {children}
      </div>
    </header>
  );
}

export {
  SettingsCard,
  SettingsCount,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupHint,
  SettingsGroupTitle,
  SettingsHeader,
  SettingsRow,
};
