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

/** The Threads tab's sections, in order: one per state a thread can be in, then the settled ones. */
const SECTIONS = [
  {label: 'Waiting for you', rank: 0},
  {label: 'Interrupted', rank: 1},
  {label: 'Working', rank: 2},
  {label: 'Recent', rank: null},
] as const;

/**
 * The right panel's Threads tab: the place's threads under a heading per state (waiting for you, interrupted, working),
 * so what each needs reads from its heading rather than its mark's colour, then the rest under Recent. `threads` comes
 * newest first.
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
  const sections = SECTIONS.map(s => ({
    label: s.label,
    rows: threads.filter(t => activeRank(t) === s.rank),
  })).filter(s => s.rows.length > 0);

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
          Threads
          {threads.length > 0 && (
            <span className="tabular-nums">{threads.length}</span>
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
        {sections.map((s, i) => (
          <section key={s.label} aria-label={s.label}>
            <SidebarSection
              className={cn(
                'flex items-center gap-1.5',
                i === 0 ? 'mt-1' : 'mt-4',
              )}
            >
              {s.label}
              <span className="tabular-nums">{s.rows.length}</span>
            </SidebarSection>
            {list(s.rows)}
          </section>
        ))}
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
          className="gap-2 pr-1 pl-[7px]"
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
        </SidebarRowMain>
        <SidebarRowActions inline>
          <SidebarAction
            onClick={() => void host.archiveThreads([thread.id], true)}
            title="Archive"
            aria-label="Archive thread"
          >
            <ArchiveIcon size={12} />
          </SidebarAction>
        </SidebarRowActions>
        {/* After the actions, so the age stays in view on hover; a click on it opens the thread. */}
        <span
          role="presentation"
          className="flex h-full shrink-0 cursor-pointer items-center pr-2 pl-1"
          onClick={() => void host.openThread(thread.id)}
        >
          <SidebarMeta>{relativeTime(thread.updatedAt)}</SidebarMeta>
        </span>
      </SidebarRow>
    </li>
  );
}
