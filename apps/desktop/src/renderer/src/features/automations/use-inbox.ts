import {useState} from 'react';

import {archiveThreads} from '@/lib/archive';
import {host} from '@/lib/host';

import type {InboxItem} from './inbox-items';

export type InboxFilter = 'all' | 'unread' | 'waiting';

export const INBOX_FILTERS: {value: InboxFilter; label: string}[] = [
  {value: 'all', label: 'All'},
  {value: 'unread', label: 'Unread'},
  {value: 'waiting', label: 'Needs you'},
];

/**
 * The Inbox's entries and what's open in it, shared by its sidebar (the list) and its page (the reading pane). Until
 * the user picks one, or once the one they picked is gone, the newest entry is open; nothing is while the automations
 * are still loading (`ready` false), so it doesn't open one entry and jump to another a moment later.
 */
export function useInbox(items: InboxItem[], ready: boolean) {
  const [picked, setPicked] = useState<string | null>(null);
  const [filter, setFilter] = useState<InboxFilter>('all');

  const shown = items.filter(
    i =>
      filter === 'all' ||
      (filter === 'unread' ? i.unread : i.state === 'waiting'),
  );

  const newest = ready ? (items[0]?.id ?? null) : null;
  const selected = items.some(i => i.id === picked) ? picked : newest;

  const markAllRead = () => {
    const ids = items.flatMap(i => (i.thread?.unread ? [i.thread.id] : []));

    if (ids.length) void host.markThreadsRead(ids, true);
  };

  /** Archives an entry's thread and opens the one that takes its place in the list. */
  const archive = (item: InboxItem) => {
    if (!item.thread) return;
    void archiveThreads([item.thread.id]);
    const rest = shown.filter(i => i.id !== item.id);
    const at = shown.findIndex(i => i.id === item.id);
    setPicked(rest[Math.min(at, rest.length - 1)]?.id ?? null);
  };

  return {
    items,
    shown,
    selected,
    select: setPicked,
    filter,
    setFilter,
    markAllRead,
    archive,
  };
}

export type Inbox = ReturnType<typeof useInbox>;
