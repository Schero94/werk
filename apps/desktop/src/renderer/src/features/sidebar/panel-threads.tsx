import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {ArchiveIcon} from 'lucide-react';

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
      {/* Laid out like the Changes tab's section headings: a 32px row, the count after the label, the action on the right. */}
      <div className="mt-1 flex h-8 shrink-0 items-center gap-0.5 px-2">
        <h2 className="flex min-w-0 flex-1 items-center gap-1.5 px-2 type-caption font-medium tracking-wide text-muted-soft uppercase">
          {active.length ? 'Active' : 'Threads'}
          {threads.length > 0 && (
            <span className="tabular-nums">
              {active.length || threads.length}
            </span>
          )}
        </h2>
        <SidebarAction
          aria-label="New thread"
          title="New thread"
          className="size-7"
          onClick={onNewThread}
        >
          <ComposeIcon className="size-4" />
        </SidebarAction>
      </div>
      <SidebarScroll aria-label="Threads">
        {threads.length === 0 && (
          <div className="flex flex-col gap-1 px-2 py-1">
            <p className="type-small text-muted-ink">No threads here yet.</p>
            <button
              type="button"
              onClick={onNewThread}
              className="-mx-2 flex cursor-pointer items-center gap-2 rounded-(--radius-control) px-2 py-1.5 text-left type-small text-ink outline-none hover:bg-hairline-soft focus-visible:bg-hairline-soft"
            >
              <ComposeIcon className="size-3.5 text-muted-ink" />
              Start a thread
            </button>
          </div>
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
