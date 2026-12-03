import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {ArchiveIcon, FileInputIcon, LifeBuoyIcon} from 'lucide-react';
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
import {archiveThreads} from '@/lib/archive';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {
  SidebarAction,
  SidebarLabel,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
} from './sidebar-parts';
import {hasMark, NEED_DOT} from './thread-needs';
import {cancelThreadPrefetch, scheduleThreadPrefetch} from './thread-prefetch';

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

  const open = () => {
    cancelThreadPrefetch(thread.id);
    openRef.current?.();
    void host.openThread(thread.id);
  };

  const commit = () => {
    setEditing(false);
    if (title.trim() && title !== thread.title)
      void host.renameThread(thread.id, title);
    else setTitle(thread.title);
  };

  return (
    <li data-archive-row={thread.id}>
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
              className={cn(
                depth ? 'pl-2' : 'pl-[11px]',
                hasMark(thread) && 'pr-1',
              )}
              onClick={open}
              onDoubleClick={startEditing}
              onMouseEnter={() => {
                if (!active) scheduleThreadPrefetch(thread.id);
              }}
              onMouseLeave={() => cancelThreadPrefetch(thread.id)}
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
            </SidebarRowMain>
            <SidebarRowActions inline>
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
                onClick={() => void archiveThreads([thread.id])}
                title="Archive"
                aria-label="Archive thread"
              >
                <ArchiveIcon size={12} />
              </SidebarAction>
            </SidebarRowActions>
            {/* After the actions, so the status mark stays in view on hover; a click on it opens the thread. Its 16px
                column lines it up with the project and place rows' dots, 4px from the actions like theirs. */}
            {hasMark(thread) && (
              <span
                role="presentation"
                className="flex h-full w-6 shrink-0 cursor-pointer items-center justify-center pr-2"
                onClick={open}
              >
                <ThreadStatusMark thread={thread} />
              </span>
            )}
          </>
        )}
      </SidebarRow>
    </li>
  );
}

/**
 * What a thread is doing or needs from you, as a spinner or haloed dot with a title saying so; nothing once settled.
 * `titled` false leaves the title out, for a mark inside a tooltip that says it instead.
 */
export function ThreadStatusMark({
  thread,
  titled = true,
}: {
  thread: ThreadSummary;
  titled?: boolean;
}): React.JSX.Element | null {
  const title = (text: string) => (titled ? text : undefined);
  if (thread.status === 'running')
    return <SpinnerIcon size={12} className="shrink-0 text-muted-ink" />;
  if (thread.status === 'waiting')
    return (
      <span
        className={cn('shrink-0', NEED_DOT.waiting)}
        title={title('Needs approval')}
      />
    );
  if (thread.failed)
    return (
      <span
        className={cn('shrink-0', NEED_DOT.interrupted)}
        title={title('Failed with an error. Open it to see why')}
      />
    );
  if (thread.interrupted)
    return (
      <span
        className={cn('shrink-0', NEED_DOT.interrupted)}
        title={title('Interrupted when n8n Loop closed. Open it to continue')}
      />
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
