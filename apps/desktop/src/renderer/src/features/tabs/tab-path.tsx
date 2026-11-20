import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {
  ArchiveIcon,
  CheckIcon,
  ChevronDownIcon,
  CopyIcon,
  GitMergeIcon,
  MessagesSquareIcon,
  PencilIcon,
} from 'lucide-react';
import {useState} from 'react';

import {ComposeIcon} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {NEED_DOT, ThreadStatusMark} from '@/features/sidebar';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

/** Matches the title bar's breadcrumb items, so the path reads as one line. */
const ITEM =
  'inline-flex h-7 min-w-0 items-center gap-1.5 rounded-(--radius-sm) px-2 type-small font-medium text-muted-ink [&_svg]:shrink-0';

const LINK =
  // Focus shows as the hover fill, not the app's focus ring, which framed the title after its menu closed.
  'cursor-pointer outline-none transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover hover:text-ink focus-visible:bg-floor-hover focus-visible:text-ink focus-visible:outline-none data-[popup-open]:bg-floor-hover [-webkit-app-region:no-drag]';

/** A step made of two buttons side by side: the title goes there, the chevron lists the others. */
const SPLIT_LEFT = 'rounded-r-none pr-1.5';
const SPLIT_RIGHT = 'rounded-l-none gap-1 pl-1 pr-1.5';

/**
 * The end of the title bar's path: the thread, a split step whose title shows the conversation and whose chevron lists
 * the other threads where it works, with how many need you. What the thread has open isn't part of the path: it's in
 * the tab strip over the page.
 */
export function TabPath({
  threadId,
  threadTitle,
  threads,
  onOpenThread,
  onNewThread,
  onArchive,
  covered,
  onConversation,
  conflicts,
}: {
  /** The thread's id, which the menu copies. Absent for a new thread. */
  threadId?: string;
  threadTitle: string;
  /** The threads the thread menu lists: those in the same place, the open one among them. */
  threads: ThreadSummary[];
  onOpenThread: (id: string) => void;
  onNewThread: () => void;
  /** Archives the open thread. */
  onArchive?: () => void;
  /** Something covers the conversation: an artifact, a terminal, or one of its pages (Context, Code Review, …). */
  covered: boolean;
  /** Brings the conversation back to the front. */
  onConversation: () => void;
  /** The checkout is mid-merge or has conflicts, and the page to resolve them isn't open: a step that opens it. */
  conflicts?: {count: number; open: () => void} | null;
}) {
  return (
    <>
      <ThreadStep
        title={threadTitle}
        threadId={threadId}
        covered={covered}
        threads={threads}
        onConversation={onConversation}
        onOpenThread={onOpenThread}
        onNewThread={onNewThread}
        onArchive={onArchive}
      />
      {conflicts && <Separator />}
      {conflicts && (
        <button
          type="button"
          title={
            conflicts.count
              ? `${conflicts.count} ${conflicts.count === 1 ? 'file has' : 'files have'} conflicts. Resolve them`
              : 'A merge is waiting to be finished'
          }
          className={cn(
            ITEM,
            LINK,
            'text-attention-ink hover:text-attention-ink',
          )}
          onClick={conflicts.open}
        >
          <GitMergeIcon size={14} />
          <span className="truncate">
            {conflicts.count
              ? `Conflicts (${conflicts.count})`
              : 'Finish merge'}
          </span>
        </button>
      )}
    </>
  );
}

/** What a thread is doing or needs from you, in words; null when it's settled and read. The row's dot carries the
 * colour, so the words stay as quiet as the time they replace. */
function statusOf(t: ThreadSummary) {
  if (t.status === 'running') return {label: 'Running'};
  if (t.status === 'waiting') return {label: 'Waiting for you'};
  if (t.interrupted) return {label: 'Interrupted'};
  if (t.unread) return {label: 'Done, not read'};

  return null;
}

/** How urgently a thread needs you, lowest first; null when it doesn't. */
function needRank(t: ThreadSummary) {
  if (t.status === 'waiting') return 0;
  if (t.interrupted) return 1;
  if (t.unread) return 2;

  return null;
}

/**
 * The thread's step: its title, which brings the conversation to the front, and a button listing the threads beside
 * it, newest first, with a new thread on top. The button shows a threads icon and how many there are; when others need
 * you, the icon gets a dot and the number counts those instead, both in the most urgent one's colour.
 */
function ThreadStep({
  title,
  threadId,
  covered,
  threads,
  onConversation,
  onOpenThread,
  onNewThread,
  onArchive,
}: {
  title: string;
  threadId?: string;
  covered: boolean;
  threads: ThreadSummary[];
  onConversation: () => void;
  onOpenThread: (id: string) => void;
  onNewThread: () => void;
  onArchive?: () => void;
}) {
  const [renaming, setRenaming] = useState(false);
  const [more, setMore] = useState(false);
  const others = threads.filter(t => t.id !== threadId);
  const needing = others
    .filter(t => needRank(t) !== null)
    .sort((a, b) => needRank(a)! - needRank(b)!);

  const top = needing[0];
  const running = others.find(t => t.status === 'running');
  const tone =
    top?.status === 'waiting'
      ? {ink: 'text-attention-ink', dot: NEED_DOT.waiting}
      : top?.interrupted
        ? {ink: 'text-danger', dot: NEED_DOT.interrupted}
        : {ink: 'text-unread', dot: NEED_DOT.unread};

  if (renaming && threadId)
    return (
      <RenameField
        initial={title}
        onDone={next => {
          setRenaming(false);
          if (next && next !== title) void host.renameThread(threadId, next);
        }}
      />
    );

  return (
    <DropdownMenu>
      <button
        type="button"
        className={cn(
          ITEM,
          LINK,
          SPLIT_LEFT,
          'max-w-[340px]',
          covered ? 'text-muted-ink' : 'text-ink',
        )}
        title={
          covered
            ? 'Show the conversation'
            : threadId
              ? `${title}\nDouble-click to rename.`
              : title
        }
        onClick={onConversation}
        onDoubleClick={() => threadId && setRenaming(true)}
      >
        <span className="truncate">{title}</span>
      </button>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            aria-label="Switch thread"
            title={
              needing.length
                ? `${needing.length} other ${needing.length === 1 ? 'thread needs' : 'threads need'} you`
                : running
                  ? 'Another thread is running'
                  : 'Switch thread'
            }
            className={cn(ITEM, LINK, SPLIT_RIGHT, 'pl-1.5')}
          />
        }
      >
        <span className="relative flex">
          {/* The dot and its halo sit in a notch cut from the icon, so the halo never tints the icon's stroke. */}
          <MessagesSquareIcon
            size={14}
            className={cn(
              'text-muted-soft',
              top &&
                '[mask-image:radial-gradient(circle_at_calc(100%-1px)_1px,transparent_6px,black_6.5px)]',
            )}
          />
          {top && (
            <span className={cn('absolute -top-0.5 -right-0.5', tone.dot)} />
          )}
        </span>
        {(top || threads.length > 0) && (
          <span
            className={cn(
              'type-caption tabular-nums',
              top ? tone.ink : 'text-muted-soft',
            )}
          >
            {top ? needing.length : threads.length}
          </span>
        )}
        {!top && running && <ThreadStatusMark thread={running} />}
        <ChevronDownIcon size={12} className="text-muted-soft" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-[320px]">
        <DropdownMenuItem onClick={onNewThread}>
          <ComposeIcon size={14} />
          New thread
        </DropdownMenuItem>
        {threads.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuGroup>
              <DropdownMenuLabel className="flex items-center justify-between">
                Threads
                <span className="tabular-nums">{threads.length}</span>
              </DropdownMenuLabel>
              {/* Newest first; past about eight rows the list scrolls, its bottom fading while more is below. */}
              <div
                ref={el => {
                  // The menu lays out after it mounts, so measure on the next frame.
                  if (el)
                    requestAnimationFrame(() =>
                      setMore(
                        el.scrollTop + el.clientHeight < el.scrollHeight - 1,
                      ),
                    );
                }}
                onScroll={e => {
                  const el = e.currentTarget;
                  setMore(el.scrollTop + el.clientHeight < el.scrollHeight - 1);
                }}
                className={cn(
                  'max-h-[256px] overflow-y-auto [scrollbar-width:thin]',
                  more &&
                    '[mask-image:linear-gradient(to_bottom,black_calc(100%-32px),transparent)]',
                )}
              >
                {threads.map(t => (
                  <ThreadItem
                    key={t.id}
                    thread={t}
                    current={t.id === threadId}
                    onOpen={() =>
                      t.id === threadId ? onConversation() : onOpenThread(t.id)
                    }
                  />
                ))}
              </div>
            </DropdownMenuGroup>
          </>
        )}
        {threadId && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setRenaming(true)}>
              <PencilIcon size={14} />
              Rename thread
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => void navigator.clipboard.writeText(threadId)}
            >
              <CopyIcon size={14} />
              Copy thread ID
            </DropdownMenuItem>
            {onArchive && (
              <DropdownMenuItem onClick={onArchive}>
                <ArchiveIcon size={14} />
                Archive thread
              </DropdownMenuItem>
            )}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** A thread in the menu: its status mark, its title, and when it last changed, which turns into its status on hover. */
function ThreadItem({
  thread,
  current,
  onOpen,
}: {
  thread: ThreadSummary;
  current: boolean;
  onOpen: () => void;
}) {
  const s = statusOf(thread);

  return (
    <DropdownMenuItem
      onClick={onOpen}
      className={cn('group/row', current && 'text-ink')}
      title={s ? `${thread.title} · ${s.label}` : thread.title}
    >
      <span className="flex w-3.5 shrink-0 justify-center">
        <ThreadStatusMark thread={thread} />
      </span>
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          (current || (thread.unread && !current)) && 'font-medium',
        )}
      >
        {thread.title}
      </span>
      {current ? (
        <CheckIcon size={14} className="ml-auto" />
      ) : (
        <span className="ml-auto shrink-0 pl-3 type-caption text-muted-soft tabular-nums">
          <span
            className={cn(
              s && 'group-hover/row:hidden group-data-[highlighted]/row:hidden',
            )}
          >
            {relativeTime(thread.updatedAt)}
          </span>
          {s && (
            <span className="hidden group-hover/row:inline group-data-[highlighted]/row:inline">
              {s.label}
            </span>
          )}
        </span>
      )}
    </DropdownMenuItem>
  );
}

function Separator() {
  return (
    <span aria-hidden className="mx-0.5 shrink-0 text-muted-soft select-none">
      /
    </span>
  );
}

export function RenameField({
  initial,
  onDone,
}: {
  initial: string;
  onDone: (title: string | null) => void;
}) {
  const [value, setValue] = useState(initial);

  return (
    <input
      // It appears because the user asked to rename the tab.
      autoFocus
      aria-label="Tab name"
      value={value}
      maxLength={100}
      className="h-7 w-44 shrink-0 rounded-(--radius-sm) bg-surface px-2 type-small font-medium text-ink ring-1 ring-hairline-strong outline-none [-webkit-app-region:no-drag]"
      onChange={e => setValue(e.target.value)}
      onFocus={e => e.target.select()}
      onBlur={() => onDone(value.trim() || null)}
      onKeyDown={e => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') onDone(null);
      }}
    />
  );
}
