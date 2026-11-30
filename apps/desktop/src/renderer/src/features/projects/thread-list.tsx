import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {ArchiveIcon, ArchiveRestoreIcon, SearchIcon} from 'lucide-react';
import {useState} from 'react';

import {ChipSelect} from '@/components/chip-select';
import {EmptyState} from '@/components/empty-state';
import {SpinnerIcon, TrashIcon} from '@/components/icons';
import {
  ItemDetail,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {Pager} from '@/components/pager';
import {
  SettingsCard,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';
import {StatusDot} from '@/components/status-dot';
import {Button} from '@/components/ui/button';
import {Input} from '@/components/ui/input';
import {usePage} from '@/components/use-page';
import {archiveThreads} from '@/lib/archive';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';

const PAGE_SIZE = 10;

type Filter = 'active' | 'archived' | 'all';
const FILTERS: {value: Filter; label: string}[] = [
  {value: 'active', label: 'Active'},
  {value: 'archived', label: 'Archived'},
  {value: 'all', label: 'All'},
];

const matchesFilter = (t: ThreadSummary, filter: Filter) =>
  filter === 'all' || (filter === 'archived' ? !!t.archivedAt : !t.archivedAt);

/**
 * The project's threads, most recently updated first, a page at a time. Built like the other list pages
 * (automations, skills): a group title with search and a filter on the right, then ItemRows in a SettingsCard.
 */
export function ThreadList({
  threads: all,
  onOpen,
}: {
  threads: ThreadSummary[];
  onOpen: (id: string) => void;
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
  const noun = threads.length === 1 ? 'thread' : 'threads';

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>
          {threads.length} {filter === 'all' ? noun : `${filter} ${noun}`}
        </SettingsGroupTitle>
        <span className="flex-1" />
        {all.length > 0 && (
          <div className="relative w-56">
            <SearchIcon
              size={13}
              className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-muted-ink"
            />
            <Input
              value={query}
              onChange={e => {
                setQuery(e.target.value);
                reset();
              }}
              placeholder="Search threads"
              aria-label="Search threads"
              className="h-8 pl-8"
              spellCheck={false}
            />
          </div>
        )}
        <ChipSelect
          align="end"
          aria-label="Show"
          label={FILTERS.find(f => f.value === filter)!.label}
          value={filter}
          onValueChange={v => {
            setFilter(v as Filter);
            reset();
          }}
          options={FILTERS.map(f => ({
            value: f.value,
            label: `${f.label} (${counts[f.value]})`,
          }))}
        />
      </SettingsGroupHead>

      <SettingsCard>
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
          visible.map(t => (
            <ThreadItem key={t.id} thread={t} onOpen={() => onOpen(t.id)} />
          ))
        )}
      </SettingsCard>

      <Pager {...pager} />
    </SettingsGroup>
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
    <ItemRow
      role="button"
      tabIndex={0}
      onClick={onOpen}
      onKeyDown={e => {
        if (e.key === 'Enter') onOpen();
      }}
      className="group cursor-pointer"
    >
      <ItemMain>
        <ItemText className="gap-1">
          <ItemName>{thread.title}</ItemName>
          <ItemDetail>
            Started {started}
            {archived && ` · archived ${relativeTime(thread.archivedAt!)}`}
          </ItemDetail>
        </ItemText>

        {thread.status === 'running' && (
          <span className="flex shrink-0 items-center gap-1.5 type-caption text-muted-ink">
            <SpinnerIcon size={12} /> Working
          </span>
        )}
        {thread.status === 'waiting' && (
          <span className="flex shrink-0 items-center gap-1.5 type-caption text-muted-ink">
            <StatusDot tone="warn" /> Needs approval
          </span>
        )}

        <span className="grid w-20 shrink-0 *:col-start-1 *:row-start-1">
          <span className="flex items-center justify-end gap-0.5 opacity-0 transition-opacity duration-(--duration-fast) group-focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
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
            {relativeTime(thread.updatedAt)}
          </span>
        </span>
      </ItemMain>
    </ItemRow>
  );
}
