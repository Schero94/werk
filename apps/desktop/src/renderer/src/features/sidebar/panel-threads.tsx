import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {ArchiveIcon} from 'lucide-react';

import {EmptyStateButton} from '@/components/empty-state';
import {ComposeIcon} from '@/components/icons';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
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
  SidebarScroll,
  SidebarSection,
} from './sidebar-parts';
import {ThreadStatusMark} from './thread-row';

/** What a thread is doing or needs from you, for its status mark's tooltip; null when it's settled and read. */
function statusOf(t: ThreadSummary) {
  if (t.status === 'waiting') return 'Waiting for you';
  if (t.status === 'running') return 'Working';
  if (t.interrupted) return 'Interrupted';
  if (t.unread) return 'Done, not read';

  return null;
}

/** Waiting first, then interrupted, then running; null for a thread that's settled. */
function activeRank(t: ThreadSummary) {
  if (t.status === 'waiting') return 0;
  if (t.interrupted) return 1;
  if (t.status === 'running') return 2;

  return null;
}

/**
 * The right panel's Threads tab: the place's threads, those running or needing you under Active, the rest under
 * Recent. `threads` comes newest first.
 */
export function PanelThreads({
  threads,
  currentId,
  onNewThread,
}: {
  threads: ThreadSummary[];
  currentId: string | null;
  onNewThread: () => void;
}): React.JSX.Element {
  const active = threads
    .filter(t => activeRank(t) !== null)
    .sort((a, b) => (activeRank(a) ?? 0) - (activeRank(b) ?? 0));

  const recent = threads.filter(t => activeRank(t) === null);

  const list = (rows: ThreadSummary[]) => (
    <ul className="flex flex-col gap-px">
      {rows.map(t => (
        <PanelThreadRow key={t.id} thread={t} current={t.id === currentId} />
      ))}
    </ul>
  );

  return (
    <>
      <div className="flex shrink-0 items-center pr-3">
        <SidebarSection className="mx-2 flex-1">
          {active.length ? 'Active' : 'Threads'}
        </SidebarSection>
        <SidebarAction
          aria-label="New thread"
          title="New thread"
          onClick={onNewThread}
        >
          <ComposeIcon size={13} />
        </SidebarAction>
      </div>
      <SidebarScroll aria-label="Threads">
        {threads.length === 0 && (
          <EmptyStateButton
            className="rounded-(--radius-control) px-2"
            icon={<ComposeIcon size={15} />}
            title="Threads working here"
            detail="Every thread on this branch shows up here, with what it needs from you. Start one."
            onClick={onNewThread}
          />
        )}
        {active.length > 0 && list(active)}
        {active.length > 0 && recent.length > 0 && (
          <SidebarSection className="mt-5">Recent</SidebarSection>
        )}
        {recent.length > 0 && list(recent)}
      </SidebarScroll>
    </>
  );
}

/** A thread on one line: its status mark (hover it for what the thread needs), title and age. */
function PanelThreadRow({
  thread,
  current,
}: {
  thread: ThreadSummary;
  current: boolean;
}) {
  const status = statusOf(thread);
  const mark = 'flex h-full w-3.5 shrink-0 items-center justify-center';

  return (
    <li>
      <SidebarRow active={current}>
        <SidebarRowMain
          className="gap-2 pl-[7px]"
          title={thread.title}
          onClick={() => void host.openThread(thread.id)}
        >
          {status ? (
            <Tooltip>
              {/* An empty title keeps the row's own title from showing over the mark too. */}
              <TooltipTrigger render={<span className={mark} title="" />}>
                <ThreadStatusMark thread={thread} untitled />
              </TooltipTrigger>
              <TooltipContent side="left">{status}</TooltipContent>
            </Tooltip>
          ) : (
            <span className={mark} />
          )}
          <SidebarLabel
            className={cn(thread.unread && !current && 'font-medium text-ink')}
          >
            {thread.title}
          </SidebarLabel>
          <SidebarMeta>{relativeTime(thread.updatedAt)}</SidebarMeta>
        </SidebarRowMain>
        <SidebarRowActions>
          <SidebarAction
            onClick={() => void host.archiveThreads([thread.id], true)}
            title="Archive"
            aria-label="Archive thread"
          >
            <ArchiveIcon size={12} />
          </SidebarAction>
        </SidebarRowActions>
      </SidebarRow>
    </li>
  );
}
