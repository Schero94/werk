import type {ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {GitMergeIcon} from 'lucide-react';
import {useState} from 'react';

import {NEED_DOT} from '@/features/sidebar';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

/** Matches the title bar's breadcrumb items, so the path reads as one line. */
const ITEM =
  'inline-flex h-7 min-w-0 items-center gap-1.5 rounded-(--radius-sm) px-2 type-small font-medium text-muted-ink [&_svg]:shrink-0';

const LINK =
  // Focus shows as the hover fill, not the app's focus ring.
  'cursor-pointer outline-none transition-[background-color,color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover hover:text-ink focus-visible:bg-floor-hover focus-visible:text-ink focus-visible:outline-none [-webkit-app-region:no-drag]';

/**
 * The end of the title bar's path: the thread's title, which shows the conversation. The other threads where it works
 * are in the right panel's Threads tab. What the thread has open isn't part of the path: it's in the tab strip over the
 * page.
 */
export function TabPath({
  threadId,
  threadTitle,
  covered,
  onConversation,
  conflicts,
}: {
  /** The thread's id, for renaming it. Absent for a new thread. */
  threadId?: string;
  threadTitle: string;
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
        onConversation={onConversation}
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

/** How urgently a thread needs you, lowest first; null when it doesn't. */
function needRank(t: ThreadSummary) {
  if (t.status === 'waiting') return 0;
  if (t.interrupted) return 1;
  if (t.unread) return 2;

  return null;
}

/**
 * The threads other than the open one that need you, most urgent first, and the colours of the most urgent one, for a
 * threads icon's dot and count. `tone` is null when none do.
 */
export function othersNeeding(
  threads: readonly ThreadSummary[],
  currentId?: string | null,
): {needing: ThreadSummary[]; tone: {ink: string; dot: string} | null} {
  const needing = threads
    .filter(t => t.id !== currentId && needRank(t) !== null)
    .sort((a, b) => (needRank(a) ?? 0) - (needRank(b) ?? 0));

  const top = needing[0];

  if (!top) return {needing, tone: null};
  if (top.status === 'waiting')
    return {needing, tone: {ink: 'text-attention-ink', dot: NEED_DOT.waiting}};
  if (top.interrupted)
    return {needing, tone: {ink: 'text-danger', dot: NEED_DOT.interrupted}};

  return {needing, tone: {ink: 'text-unread', dot: NEED_DOT.unread}};
}

/** The thread's step: its title, which brings the conversation to the front. Double-click renames it. */
function ThreadStep({
  title,
  threadId,
  covered,
  onConversation,
}: {
  title: string;
  threadId?: string;
  covered: boolean;
  onConversation: () => void;
}) {
  const [renaming, setRenaming] = useState(false);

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
    <button
      type="button"
      className={cn(
        ITEM,
        LINK,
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
