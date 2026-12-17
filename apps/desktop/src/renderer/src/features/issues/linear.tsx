import type {
  LinearIssue,
  LinearStatus,
} from '@n8n-loop/protocol/host-api/types';
import type {ReactNode} from 'react';

import {cn} from '@/lib/utils';

import {type StatusKind, statusKind} from './issue-link';

/** Linear's own status colours. */
const COLOR: Record<StatusKind, string> = {
  backlog: '#bec2c8',
  unstarted: '#a6abb4',
  progress: '#f2c94c',
  review: '#4cb782',
  blocked: '#eb5757',
  done: '#5e6ad2',
  canceled: '#95a2b3',
};

/**
 * Linear's status circle: dashed for backlog, empty for unstarted, a pie for started ones (half for In Progress,
 * three quarters for Review), red with a dash for Blocked, a filled check once completed, a grey cross if canceled.
 */
export function StatusIcon({
  status,
  size = 12,
  className,
}: {
  status: LinearStatus;
  size?: number;
  className?: string;
}): ReactNode {
  const kind = statusKind(status);
  const color = COLOR[kind];
  const pie = (fraction: number) => (
    <circle
      cx="7"
      cy="7"
      r="2"
      fill="none"
      stroke={color}
      strokeWidth="4"
      strokeDasharray={`${fraction * 2 * Math.PI * 2} 100`}
      transform="rotate(-90 7 7)"
    />
  );

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 14 14"
      aria-label={status.name}
      role="img"
      className={cn('shrink-0', className)}
    >
      {kind === 'done' || kind === 'canceled' ? (
        <>
          <circle cx="7" cy="7" r="6.5" fill={color} />
          <path
            d={kind === 'done' ? 'M4.3 7.2 6.1 9l3.6-3.8' : 'M5 5l4 4M9 5 5 9'}
            fill="none"
            stroke="white"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </>
      ) : (
        <>
          <circle
            cx="7"
            cy="7"
            r="6"
            fill="none"
            stroke={color}
            strokeWidth="1.5"
            strokeDasharray={kind === 'backlog' ? '1.4 1.74' : undefined}
          />
          {kind === 'progress' && pie(0.5)}
          {kind === 'review' && pie(0.75)}
          {kind === 'blocked' && (
            <path
              d="M4.4 7h5.2"
              stroke={color}
              strokeWidth="1.6"
              strokeLinecap="round"
            />
          )}
        </>
      )}
    </svg>
  );
}

/**
 * An issue's ID as a quiet mono link to Linear (opened in the default browser), its status icon first. Until the issue
 * is read (or while Linear isn't connected) it's the bare ID, without icon or link.
 */
export function IssueChip({
  id,
  issue,
  className,
}: {
  id: string;
  issue?: LinearIssue;
  className?: string;
}): ReactNode {
  const base =
    'flex shrink-0 items-center gap-1 rounded-(--radius-xs) font-mono text-[10.5px] font-normal tracking-normal text-muted-soft';

  if (!issue)
    return (
      <span className={cn(base, className)} title={`Linear issue ${id}`}>
        {id}
      </span>
    );

  return (
    // Web links in the app window open in the system browser (see the main window's open handler).
    <a
      href={issue.url}
      target="_blank"
      rel="noreferrer"
      onClick={e => e.stopPropagation()}
      className={cn(
        base,
        'cursor-pointer hover:text-ink hover:underline',
        className,
      )}
      title={`Open ${id} in Linear · ${issue.title} · ${issue.status.name}`}
    >
      <StatusIcon status={issue.status} size={11} />
      {id}
    </a>
  );
}
