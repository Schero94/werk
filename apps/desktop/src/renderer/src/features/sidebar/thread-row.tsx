import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {
  ArchiveIcon,
  CircleAlertIcon,
  FileInputIcon,
  LifeBuoyIcon,
} from 'lucide-react';
import {memo, useRef, useState} from 'react';

import {MoreIcon, SpinnerIcon} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Input} from '@/components/ui/input';
import {canExport, openExport} from '@/features/thread-bundle';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {
  SidebarAction,
  SidebarLabel,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
} from './sidebar-parts';

/**
 * A thread in the sidebar. `depth` indents it under a group header. Memoized on the thread object (kept stable across
 * workspace pushes when it didn't change), so many agents changing status only re-render their own rows. `onOpen` is
 * usually an inline closure, so it's left out of the comparison and the latest one is called.
 */
export const ThreadRow = memo(
  ThreadRowInner,
  (a, b) =>
    a.thread === b.thread && a.active === b.active && a.depth === b.depth,
);

function ThreadRowInner({
  thread,
  active,
  onOpen,
  depth = 0,
}: {
  thread: ThreadSummary;
  active: boolean;
  onOpen?: () => void;
  depth?: 0 | 1;
}) {
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(thread.title);

  const startEditing = () => {
    setTitle(thread.title);
    setEditing(true);
  };

  const commit = () => {
    setEditing(false);
    if (title.trim() && title !== thread.title)
      void host.renameThread(thread.id, title);
    else setTitle(thread.title);
  };

  return (
    <li>
      {/* Indented by margin, not padding, so the fill starts just before the title instead of under the header's icon. */}
      <SidebarRow active={active} className={depth ? 'ml-[22px]' : undefined}>
        {editing ? (
          <Input
            // Input's md:text-sm is a variant, so it outranks type-small unless the size is restated at md.
            className={cn(
              'mr-1 h-6 min-w-0 flex-1 rounded-(--radius-xs) border-hairline-strong bg-surface px-1 py-0 type-small text-ink outline-3 outline-focus-ring outline-solid focus-visible:border-hairline-strong md:text-(length:--text-small-size)',
              depth ? 'ml-[4px]' : 'ml-[7px]',
            )}
            value={title}
            autoFocus
            onFocus={e => e.currentTarget.select()}
            onChange={e => setTitle(e.target.value)}
            onBlur={commit}
            onKeyDown={e => {
              if (e.key === 'Enter') commit();

              if (e.key === 'Escape') {
                setTitle(thread.title);
                setEditing(false);
              }
            }}
          />
        ) : (
          <>
            <SidebarRowMain
              className={depth ? 'pl-2' : 'pl-[11px]'}
              onClick={() => {
                openRef.current?.();
                void host.openThread(thread.id);
              }}
              onDoubleClick={startEditing}
              title={[
                thread.title,
                thread.placement === 'cloud' && 'cloud sandbox',
                thread.imported && 'imported',
              ]
                .filter(Boolean)
                .join(' · ')}
            >
              {thread.imported && (
                <FileInputIcon
                  size={12}
                  className="-ml-0.5 shrink-0 text-muted-soft"
                />
              )}
              <SidebarLabel
                className={cn(
                  thread.unread && !active && 'font-medium text-ink',
                )}
              >
                {thread.title}
              </SidebarLabel>
              <ThreadStatusMark thread={thread} />
            </SidebarRowMain>
            <SidebarRowActions>
              {canExport() && (
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <SidebarAction
                        title="Thread actions"
                        aria-label={`Actions for ${thread.title}`}
                      />
                    }
                  >
                    <MoreIcon size={14} />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    align="end"
                    sideOffset={6}
                    className="min-w-48"
                  >
                    <DropdownMenuItem onClick={() => openExport(thread.id)}>
                      <LifeBuoyIcon size={13} />
                      Report a problem…
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              <SidebarAction
                onClick={() => void host.archiveThreads([thread.id], true)}
                title="Archive"
                aria-label="Archive thread"
              >
                <ArchiveIcon size={12} />
              </SidebarAction>
            </SidebarRowActions>
          </>
        )}
      </SidebarRow>
    </li>
  );
}

/** The haloed dot every thread state uses, wherever it shows: thread rows, place headers, the title bar's switcher. */
export const NEED_DOT = {
  waiting:
    'size-1.5 rounded-full bg-attention shadow-[0_0_0_2px_var(--color-attention-ring)]',
  running:
    'size-1.5 rounded-full bg-muted-ink shadow-[0_0_0_2px_color-mix(in_oklab,var(--color-muted-ink)_45%,transparent)]',
  interrupted:
    'size-1.5 rounded-full bg-danger shadow-[0_0_0_2px_color-mix(in_oklab,var(--color-danger)_45%,transparent)]',
  unread:
    'size-1.5 rounded-full bg-unread shadow-[0_0_0_2px_var(--color-unread-ring)]',
} as const;

/** `untitled` drops the marks' own titles, for a caller that explains the mark in a tooltip of its own. */
export function ThreadStatusMark({
  thread,
  untitled = false,
}: {
  thread: ThreadSummary;
  untitled?: boolean;
}) {
  const title = (text: string) => (untitled ? undefined : text);

  if (thread.status === 'running')
    return <SpinnerIcon size={12} className="shrink-0 text-muted-ink" />;
  if (thread.status === 'waiting')
    return (
      <span
        className={cn('shrink-0', NEED_DOT.waiting)}
        title={title('Needs approval')}
      />
    );
  if (thread.interrupted)
    return (
      <span
        className="flex shrink-0 text-danger"
        title={title('Interrupted when n8n Loop closed. Open it to continue')}
      >
        <CircleAlertIcon size={12} />
      </span>
    );
  if (thread.unread)
    return (
      <span
        className={cn('shrink-0', NEED_DOT.unread)}
        title={title('Done, not read yet')}
      />
    );

  return null;
}
