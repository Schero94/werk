import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {ArchiveIcon, ArchiveRestoreIcon, SearchIcon} from 'lucide-react';
import {useState} from 'react';

import {EmptyState} from '@/components/empty-state';
import {ComposeIcon, SpinnerIcon, TrashIcon} from '@/components/icons';
import {Pager} from '@/components/pager';
import {Button} from '@/components/ui/button';
import {usePage} from '@/components/use-page';
import {archiveThreads} from '@/lib/archive';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

const PAGE_SIZE = 10;

type Filter = 'active' | 'archived' | 'all';
const FILTERS: {value: Filter; label: string}[] = [
  {value: 'active', label: 'Active'},
  {value: 'archived', label: 'Archived'},
  {value: 'all', label: 'All'},
];

const matchesFilter = (t: ThreadSummary, filter: Filter) =>
  filter === 'all' || (filter === 'archived' ? !!t.archivedAt : !t.archivedAt);

/** The project's threads, most recently updated first: filter pills and search over a flat list, a page at a time. */
export function ThreadList({
  threads: all,
  onOpen,
  onNew,
}: {
  threads: ThreadSummary[];
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('active');
  const [query, setQuery] = useState('');

  const counts: Record<Filter, number> = {
    active: all.filter(t => !t.archivedAt).length,
    archived: all.filter(t => t.archivedAt).length,
    all: all.length,
  };

  const needle = query.trim().toLowerCase();
  const threads = all.filter(
    t =>
      matchesFilter(t, filter) &&
      (!needle || t.title.toLowerCase().includes(needle)),
  );

  const {visible, pager, reset} = usePage(threads, PAGE_SIZE);

  return (
    <section className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <div className="flex items-center gap-1" role="tablist">
          {FILTERS.map(f => (
            <button
              key={f.value}
              type="button"
              role="tab"
              aria-selected={filter === f.value}
              onClick={() => {
                setFilter(f.value);
                reset();
              }}
              className={cn(
                'flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 type-small transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out)',
                filter === f.value
                  ? 'bg-selected text-ink'
                  : 'text-muted-ink hover:bg-floor-hover hover:text-ink',
              )}
            >
              {f.label}
              <span className="tabular-nums opacity-60">{counts[f.value]}</span>
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <label className="flex h-8 w-64 items-center gap-2 rounded-(--radius-control) bg-surface-card px-2.5 text-muted-ink focus-within:text-ink">
          <SearchIcon size={13} />
          <input
            value={query}
            onChange={e => {
              setQuery(e.target.value);
              reset();
            }}
            placeholder="Search threads"
            aria-label="Search threads"
            className="min-w-0 flex-1 bg-transparent type-small text-ink outline-none placeholder:text-muted-ink"
          />
        </label>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          title="New thread"
          aria-label="New thread"
          onClick={onNew}
        >
          <ComposeIcon size={14} />
        </Button>
      </div>

      {threads.length === 0 ? (
        needle ? (
          <EmptyState
            title="No matching threads"
            detail={`Nothing here matches "${query.trim()}".`}
          />
        ) : filter === 'archived' ? (
          <EmptyState
            title="No archived threads"
            detail="Threads you archive appear here, and can be brought back."
          />
        ) : (
          <EmptyState
            title="No threads yet"
            detail="Threads appear here once you send a first message."
          />
        )
      ) : (
        <div className="flex flex-col">
          {visible.map(t => (
            <ThreadItem key={t.id} thread={t} onOpen={() => onOpen(t.id)} />
          ))}
        </div>
      )}

      <Pager {...pager} />
    </section>
  );
}

function ThreadItem({
  thread,
  onOpen,
}: {
  thread: ThreadSummary;
  onOpen: () => void;
}) {
  const archived = !!thread.archivedAt;
  const started = new Date(thread.createdAt).toLocaleDateString(undefined, {
    dateStyle: 'medium',
  });

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={e => {
        if (e.key === 'Enter') onOpen();
      }}
      title={`Started ${started}`}
      className="group -mx-3 flex cursor-pointer items-center gap-3 rounded-(--radius-control) px-3 py-2.5 transition-[background-color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover focus-visible:bg-floor-hover focus-visible:outline-none"
    >
      <span className="flex w-4 shrink-0 justify-center text-muted-ink">
        {thread.status === 'running' ? (
          <SpinnerIcon size={13} />
        ) : (
          <span
            className={cn(
              'size-2 rounded-full',
              thread.status === 'waiting' ? 'bg-attention' : 'bg-hairline',
            )}
          />
        )}
      </span>
      <span className="min-w-0 flex-1 truncate type-small font-medium text-ink">
        {thread.title}
      </span>
      {thread.status === 'waiting' && (
        <span className="shrink-0 type-caption text-muted-ink">
          Needs approval
        </span>
      )}
      <span className="grid w-24 shrink-0 *:col-start-1 *:row-start-1">
        <span className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity duration-(--duration-fast) group-focus-within:opacity-100 group-hover:opacity-100">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title={archived ? 'Unarchive' : 'Archive'}
            aria-label={archived ? 'Unarchive thread' : 'Archive thread'}
            onClick={e => {
              e.stopPropagation();
              void archiveThreads([thread.id], !archived);
            }}
          >
            {archived ? (
              <ArchiveRestoreIcon size={13} />
            ) : (
              <ArchiveIcon size={13} />
            )}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            title="Delete"
            aria-label="Delete thread"
            onClick={e => {
              e.stopPropagation();
              if (confirm(`Delete "${thread.title}"? This can't be undone.`))
                void host.deleteThread(thread.id);
            }}
          >
            <TrashIcon size={13} />
          </Button>
        </span>
        {/* Stacked over the buttons and only faded out on hover, so it mustn't take their clicks. */}
        <span className="pointer-events-none self-center text-right type-caption text-muted-ink tabular-nums transition-opacity duration-(--duration-fast) group-focus-within:opacity-0 group-hover:opacity-0">
          {thread.archivedAt
            ? `Archived ${relativeTime(thread.archivedAt)}`
            : relativeTime(thread.updatedAt)}
        </span>
      </span>
    </div>
  );
}
