import type {AppProposal} from '@n8n-loop/protocol';
import type {ComponentProps, ReactNode} from 'react';

import {cn} from '@/lib/utils';

/** What every domain's card for an app proposal gets. */
export interface ProposalCardProps<P extends AppProposal = AppProposal> {
  proposal: P;
  status: 'pending' | 'approved' | 'rejected';
  /** Once approved: whether this card shows its target live, or just what it did because a newer card does. */
  live?: boolean;
  /** The tool call applying it: still running, or how it went. */
  result?: {status: 'running' | 'ok' | 'error'; summary?: string};
  /** Approves (with `revised` when the user changed the proposal) or declines it, with a note for the agent. */
  onAnswer: (approved: boolean, revised?: P, note?: string) => Promise<void>;
}

/**
 * The frame of anything the agent asks the user: a body (ProposalBody), then the decision (ProposalActions).
 * While it waits it carries the attention tint and a soft ring; `settled` drops both once it's answered.
 */
export function ProposalFrame({
  className,
  settled,
  ...props
}: ComponentProps<'div'> & {settled?: boolean}) {
  return (
    <div
      className={cn(
        'flex flex-col overflow-hidden rounded-(--radius-card) border bg-surface transition-[border-color,box-shadow] duration-(--duration-base) ease-(--ease-out)',
        settled
          ? 'border-hairline'
          : 'border-[color-mix(in_srgb,var(--color-attention)_70%,var(--color-hairline))] shadow-[0_0_0_3px_var(--color-attention-ring)]',
        className,
      )}
      {...props}
    />
  );
}

/** The padded content of a ProposalFrame. */
export function ProposalBody({className, ...props}: ComponentProps<'div'>) {
  return (
    <div
      className={cn('flex flex-col gap-3 px-4 py-3.5', className)}
      {...props}
    />
  );
}

/** A small tile for the header's icon. */
function ProposalIcon({className, ...props}: ComponentProps<'span'>) {
  return (
    <span
      aria-hidden
      className={cn(
        'inline-flex size-6 shrink-0 items-center justify-center rounded-(--radius-control) bg-[color-mix(in_srgb,var(--color-attention)_22%,var(--color-surface))] text-ink',
        className,
      )}
      {...props}
    />
  );
}

/** What's being asked, in a line: an icon, a quiet label above the title, and anything that sits at the end. */
export function ProposalHeader({
  icon,
  eyebrow,
  title,
  aside,
}: {
  icon: ReactNode;
  eyebrow?: ReactNode;
  title: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="flex items-start gap-2.5">
      <ProposalIcon className={eyebrow ? 'mt-0.5' : undefined}>
        {icon}
      </ProposalIcon>
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        {eyebrow && (
          <span className="type-caption font-medium text-muted-ink [--text-caption-size:11px]">
            {eyebrow}
          </span>
        )}
        <span
          className={cn(
            'min-w-0 type-body-strong text-ink',
            !eyebrow && 'leading-6',
          )}
        >
          {title}
        </span>
      </div>
      {aside}
    </div>
  );
}

/** The decision row along the bottom: a hint or control at the start, the buttons at the end. */
export function ProposalActions({
  leading,
  children,
}: {
  leading?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-11 items-center gap-2 border-t border-hairline-soft bg-surface-soft px-3 py-2">
      {leading}
      <div className="ml-auto flex shrink-0 items-center gap-2">{children}</div>
    </div>
  );
}

/** A keyboard key, for shortcut hints. */
export function Kbd({className, ...props}: ComponentProps<'kbd'>) {
  return (
    <kbd
      className={cn(
        'inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-hairline bg-surface px-1 font-sans text-[10.5px] font-medium text-muted-ink tabular-nums',
        className,
      )}
      {...props}
    />
  );
}

/** One quiet line for a proposal that's done with, e.g. declined. */
export function ProposalNote({
  icon,
  children,
}: {
  icon: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1.5 px-1.5 py-[3px] type-small text-muted-soft">
      <span className="flex size-3 shrink-0 items-center justify-center">
        {icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
    </div>
  );
}
