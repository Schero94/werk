import type {ReactNode} from 'react';

import {cn} from '@/lib/utils';

/** A captioned group in the export and import dialogs. */
export function Section({
  title,
  children,
}: {
  title: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-1.5">
      <div className="type-caption font-medium text-muted-ink">{title}</div>
      {children}
    </div>
  );
}

export function Rows({children}: {children: ReactNode}) {
  return (
    <div className="divide-y divide-hairline-soft rounded-(--radius-control) border border-hairline-soft bg-surface-card">
      {children}
    </div>
  );
}

export function Row({
  icon,
  title,
  note,
  meta,
  tone,
}: {
  icon?: ReactNode;
  title: ReactNode;
  note?: ReactNode;
  meta?: ReactNode;
  tone?: 'warn';
}) {
  return (
    <div className="flex items-start gap-2 px-2.5 py-1.5 type-small">
      {icon && (
        <span
          className={cn(
            'mt-0.5 flex shrink-0 text-muted-soft [&_svg]:size-3.25',
            tone === 'warn' && 'text-attention-ink',
          )}
        >
          {icon}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="text-ink">{title}</div>
        {note && (
          <div className="type-caption break-words text-muted-soft">{note}</div>
        )}
      </div>
      {meta && (
        <span className="shrink-0 type-caption text-muted-soft tabular-nums">
          {meta}
        </span>
      )}
    </div>
  );
}

/** What the exporter wrote about the problem. */
export function NoteQuote({
  note,
  className,
}: {
  note: string;
  className?: string;
}) {
  return (
    <blockquote
      className={cn(
        'border-l-2 border-hairline-strong pl-2.5 type-small whitespace-pre-wrap text-body italic',
        className,
      )}
    >
      {note}
    </blockquote>
  );
}
