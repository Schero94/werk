import type {ThreadSummary} from '@rokura/protocol/host-api/types';
import {ArchiveIcon, ArchiveRestoreIcon, MessageSquareIcon} from 'lucide-react';
import {useState} from 'react';

import {EmptyState} from '@/components/empty-state';
import {ComposeIcon, SpinnerIcon, TrashIcon} from '@/components/icons';
import {
  ItemDetail,
  ItemIcon,
  ItemMain,
  ItemName,
  ItemRow,
  ItemText,
} from '@/components/item-row';
import {Pager, usePage} from '@/components/pager';
import {
  SettingsCard,
  SettingsCount,
  SettingsGroup,
  SettingsGroupHead,
  SettingsGroupTitle,
} from '@/components/settings-group';
import {Button} from '@/components/ui/button';
import {Tabs, TabsList, TabsTrigger} from '@/components/ui/tabs';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';

const PAGE_SIZE = 10;

/** The project's threads, most recently updated first, a page at a time. */
export function ThreadList({
  threads: all,
  onOpen,
  onNew,
}: {
  threads: ThreadSummary[];
  onOpen: (id: string) => void;
  onNew: () => void;
}) {
  const [filter, setFilter] = useState<'active' | 'archived'>('active');
  const archivedCount = all.filter(t => t.archivedAt).length;
  const threads = all.filter(t =>
    filter === 'archived' ? t.archivedAt : !t.archivedAt,
  );

  const {visible, pager, reset} = usePage(threads, PAGE_SIZE);

  return (
    <SettingsGroup>
      <SettingsGroupHead>
        <SettingsGroupTitle>Threads</SettingsGroupTitle>
        <SettingsCount>{threads.length}</SettingsCount>
        <span className="flex-1" />
        <Tabs
          value={filter}
          onValueChange={value => {
            setFilter(value as typeof filter);
            reset();
          }}
        >
          <TabsList>
            <TabsTrigger value="active">Active</TabsTrigger>
            <TabsTrigger value="archived">
              Archived
              {archivedCount > 0 && (
                <span className="text-muted-ink tabular-nums">
                  {archivedCount}
                </span>
              )}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          title="New thread"
          aria-label="New thread"
          onClick={onNew}
          className="cursor-pointer transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-surface-card hover:text-ink"
        >
          <ComposeIcon size={13} />
        </Button>
      </SettingsGroupHead>

      {threads.length === 0 ? (
        <SettingsCard>
          {filter === 'archived' ? (
            <EmptyState
              title="No archived threads"
              detail="Threads you archive appear here, and can be brought back."
            />
          ) : (
            <EmptyState
              title="No threads yet"
              detail="Threads appear here once you send a first message."
            />
          )}
        </SettingsCard>
      ) : (
        <SettingsCard>
          {visible.map(t => (
            <ThreadItem key={t.id} thread={t} onOpen={() => onOpen(t.id)} />
          ))}
        </SettingsCard>
      )}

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
  const status =
    thread.status === 'running'
      ? 'Running'
      : thread.status === 'waiting'
        ? 'Needs approval'
        : null;

  return (
    <ItemRow className="cursor-pointer" onClick={onOpen}>
      <ItemMain>
        <ItemIcon>
          {thread.status === 'running' ? (
            <SpinnerIcon size={16} />
          ) : (
            <MessageSquareIcon size={16} />
          )}
        </ItemIcon>
        <ItemText>
          <span className="flex min-w-0 items-center gap-2">
            <ItemName title={thread.title}>{thread.title}</ItemName>
            {status && (
              <span className="shrink-0 type-caption font-normal text-muted-ink">
                {status}
              </span>
            )}
          </span>
          <ItemDetail>
            {thread.archivedAt
              ? `Archived ${relativeTime(thread.archivedAt)} · `
              : ''}
            Updated {relativeTime(thread.updatedAt)} · Started{' '}
            {new Date(thread.createdAt).toLocaleDateString(undefined, {
              dateStyle: 'medium',
            })}
          </ItemDetail>
        </ItemText>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          title={thread.archivedAt ? 'Unarchive' : 'Archive'}
          aria-label={thread.archivedAt ? 'Unarchive thread' : 'Archive thread'}
          onClick={e => {
            e.stopPropagation();
            void host.archiveThreads([thread.id], !thread.archivedAt);
          }}
        >
          {thread.archivedAt ? (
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
      </ItemMain>
    </ItemRow>
  );
}
