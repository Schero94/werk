import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {ArchiveIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import {archiveThreads} from '@/lib/archive';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

import {
  SidebarAction,
  SidebarLabel,
  SidebarMeta,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
} from './sidebar-parts';
import {hasMark} from './thread-needs';
import {cancelThreadPrefetch, scheduleThreadPrefetch} from './thread-prefetch';
import {ThreadStatusMark} from './thread-row';

/**
 * A thread in a list (the sidebar's Recent, the right panel's Threads): an optional `icon` before its title, then its
 * status mark, or its age when it has none, at the end, where it stays in view beside the archive action on hover.
 * `title` is the row's tooltip, the thread's title by default. `note` is a quiet word after the title, such as its
 * board stage.
 */
export function ThreadListRow({
  thread,
  active,
  prefix,
  icon,
  title = thread.title,
  note,
  trailing,
  dimmed = false,
  onOpen,
  children,
}: {
  thread: ThreadSummary;
  active: boolean;
  prefix?: ReactNode;
  icon?: ReactNode;
  title?: string;
  note?: string | null;
  trailing?: ReactNode;
  /** Quiet down a finished (merged or deleted) thread until hovered or focused. */
  dimmed?: boolean;
  onOpen?: () => void;
  children?: ReactNode;
}): React.JSX.Element {
  const open = () => {
    cancelThreadPrefetch(thread.id);
    onOpen?.();
    void host.openThread(thread.id);
  };

  const mark = hasMark(thread);
  // Every mark but the spinner is something for you to see to (an answer, a restart, a finished turn), so its title
  // stands out; a running thread needs nothing yet, and the open one is lit by its row already.
  const needsYou = mark && thread.status !== 'running' && !active;

  return (
    <li data-archive-row={thread.id}>
      <SidebarRow
        active={active}
        className={cn(
          'h-[28px]',
          dimmed &&
            !active &&
            !needsYou &&
            'opacity-[0.55] transition-[background-color,opacity] hover:opacity-[0.92] focus-within:opacity-[0.92] motion-reduce:transition-none',
        )}
      >
        <SidebarRowMain
          className="gap-2 pr-1"
          title={title}
          onClick={open}
          onMouseEnter={() => {
            if (!active) scheduleThreadPrefetch(thread.id);
          }}
          onMouseLeave={() => cancelThreadPrefetch(thread.id)}
        >
          {prefix}
          {icon && (
            <span className="flex w-4 shrink-0 justify-center">{icon}</span>
          )}
          <SidebarLabel
            className={cn('text-[12.5px]', needsYou && 'font-medium text-ink')}
          >
            {thread.title}
          </SidebarLabel>
          {note && (
            <SidebarMeta className="max-w-[35%] truncate group-hover/row:hidden group-has-[:focus-visible]/row:hidden">
              {note}
            </SidebarMeta>
          )}
        </SidebarRowMain>
        {trailing}
        <SidebarRowActions inline>
          <SidebarAction
            onClick={() => void archiveThreads([thread.id])}
            title="Archive"
            aria-label="Archive thread"
          >
            <ArchiveIcon size={12} />
          </SidebarAction>
        </SidebarRowActions>
        {/* After the actions, so the status mark or age stays in view on hover; a click on it opens the thread. A mark
            sits centred in a 16px column, 4px from the actions, like the project rows' dots, so they line up down the
            sidebar; an age, which has no column around it, keeps 8px. */}
        <span
          role="presentation"
          className={cn(
            'flex h-full shrink-0 cursor-pointer items-center pr-2',
            mark ? 'w-6 justify-center' : 'pl-1',
          )}
          onClick={open}
        >
          {mark ? (
            <ThreadStatusMark thread={thread} />
          ) : (
            <SidebarMeta>{relativeTime(thread.updatedAt)}</SidebarMeta>
          )}
        </span>
      </SidebarRow>
      {children}
    </li>
  );
}
