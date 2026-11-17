import type {BranchLog} from '@n8n-loop/protocol/host-api/types';
import {
  CheckIcon,
  ChevronRightIcon,
  FileIcon,
  GitBranchIcon,
  MessageSquareIcon,
  RotateCwIcon,
  Undo2Icon,
} from 'lucide-react';
import {type ReactNode, useEffect, useMemo, useState} from 'react';

import {VirtualRows} from '@/components/virtual-rows';
import {SidebarAction} from '@/features/sidebar';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {FilePath} from './diff-stat';
import type {FileChange} from './file-changes';
import {buildTree, treeOrder} from './file-tree';
import type {ReviewComment} from './review';
import {
  type FileStatus,
  type LoadedDiff,
  lineStats,
  totalStats,
} from './use-file-diffs';
import type {GitActions} from './use-git-state';

/** Every file row is this tall, so the list can draw only the rows in view. */
const ROW_HEIGHT = 28;

const STATUS: Record<
  FileStatus,
  {letter: string; label: string; className: string}
> = {
  new: {letter: 'A', label: 'Added', className: 'text-success-ink'},
  modified: {letter: 'M', label: 'Modified', className: 'text-warning-ink'},
  deleted: {letter: 'D', label: 'Deleted', className: 'text-error-ink'},
};

/**
 * The right panel's Changes tab, as an editor's source control shows it: the thread's branch against the default one,
 * its uncommitted files, each of which can be discarded, and the branch's latest commits. Committing stays in the
 * changes bar above the composer.
 */
export function SourceControl({
  threadId,
  changes,
  diffs,
  statuses,
  comments,
  viewed,
  git,
  cloud,
  onOpen,
  onViewAll,
}: {
  threadId: string | null;
  changes: FileChange[];
  diffs: Map<string, LoadedDiff>;
  statuses: Map<string, FileStatus>;
  /** The review's comments and the files marked viewed, shown on each file's row. */
  comments: ReviewComment[];
  viewed: Set<string>;
  git: GitActions;
  /** A cloud thread's files can't be discarded yet. */
  cloud: boolean;
  /** A file was clicked: show it on the Changes page. */
  onOpen: (path: string) => void;
  onViewAll: () => void;
}) {
  const [changesOpen, setChangesOpen] = useState(true);
  const [commitsOpen, setCommitsOpen] = useState(true);
  const [note, setNote] = useState<string | null>(null);
  const log = useBranchLog(threadId, git);
  // In the Changes page's order, so the list reads like the page.
  const files = useMemo(() => treeOrder(buildTree(changes)), [changes]);
  const {additions, deletions} = totalStats(changes, diffs);
  const notesByPath = useMemo(() => {
    const counts = new Map<string, number>();
    for (const c of comments) counts.set(c.path, (counts.get(c.path) ?? 0) + 1);

    return counts;
  }, [comments]);

  const canDiscard = !cloud && git.busy === null;

  const discard = async (paths: string[]) => {
    const what =
      paths.length === 1
        ? paths[0]?.split(/[\\/]/).at(-1)
        : `all ${paths.length} files`;

    if (!confirm(`Discard the changes in ${what}? This can't be undone.`))
      return;
    const skipped = await git.discard(paths);
    setNote(
      skipped?.length
        ? `${skipped.length === 1 ? 'One file was' : `${skipped.length} files were`} left as they are: other threads changed them too, or they're outside git.`
        : null,
    );
  };

  const renderRow = (change: FileChange) => {
    const {path} = change;
    const status = statuses.get(path);
    const stats = lineStats(change, diffs.get(path));
    const notes = notesByPath.get(path) ?? 0;
    const seen = viewed.has(path);

    return (
      <div className="group/file flex h-full items-center gap-1.5 rounded-(--radius-sm) pr-2 pl-2 transition-colors duration-(--duration-fast) hover:bg-surface-card">
        <button
          type="button"
          onClick={() => onOpen(path)}
          className={cn(
            'flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left',
            seen ? 'text-muted-ink' : 'text-body-strong',
          )}
        >
          <FileIcon
            size={14}
            strokeWidth={1.5}
            className="shrink-0 text-muted-soft"
          />
          <FilePath path={path} />
          {seen && (
            <CheckIcon
              size={13}
              aria-label="Viewed"
              className="shrink-0 text-success-ink"
            />
          )}
        </button>
        {notes > 0 && (
          <span
            title={`${notes} review comment${notes === 1 ? '' : 's'}`}
            className="inline-flex shrink-0 items-center gap-0.5 text-[12px] text-muted-ink"
          >
            <MessageSquareIcon size={12} />
            {notes}
          </span>
        )}
        {!cloud && (
          <SidebarAction
            aria-label={`Discard changes in ${path}`}
            title="Discard changes"
            disabled={!canDiscard}
            onClick={() => void discard([path])}
            className="opacity-0 group-hover/file:opacity-100 focus-visible:opacity-100"
          >
            <Undo2Icon size={13} />
          </SidebarAction>
        )}
        <span className="shrink-0 font-mono text-[12px] tabular-nums">
          <span className="text-diff-insert-ink">+{stats.additions}</span>{' '}
          <span className="text-diff-delete-ink">−{stats.deletions}</span>
        </span>
        {status && (
          <span
            title={STATUS[status].label}
            className={cn(
              'w-3 shrink-0 text-center font-mono text-[12px] font-semibold',
              STATUS[status].className,
            )}
          >
            {STATUS[status].letter}
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {log && (
        <div className="shrink-0 px-4 pb-2">
          <p className="flex items-center gap-1.5 type-small font-medium text-ink">
            <GitBranchIcon size={14} className="shrink-0 text-muted-ink" />
            <span className="truncate" title={log.branch ?? 'Detached HEAD'}>
              {log.branch ?? 'Detached HEAD'}
            </span>
          </p>
          <p className="mt-0.5 flex items-center gap-2 font-mono text-[12px] text-muted-ink">
            <span className="text-diff-insert-ink">+{additions}</span>
            <span className="text-diff-delete-ink">−{deletions}</span>
            {log.base && log.base !== log.branch && (
              <span
                className="truncate"
                title={`${log.behind} behind and ${log.ahead} ahead of ${log.base}`}
              >
                → {log.base}
                {log.behind > 0 && ` ↓${log.behind}`}
                {log.ahead > 0 && ` ↑${log.ahead}`}
              </span>
            )}
          </p>
        </div>
      )}
      {(git.error ?? note) && (
        <p
          aria-live="polite"
          className="shrink-0 px-4 pb-2 type-caption text-muted-ink"
        >
          {git.error ?? note}
        </p>
      )}
      <Section
        title="Changes"
        count={changes.length}
        open={changesOpen}
        onToggle={() => setChangesOpen(o => !o)}
      >
        {canDiscard && changes.length > 0 && (
          <SidebarAction
            aria-label="Discard all changes"
            title="Discard all changes"
            onClick={() => void discard(changes.map(c => c.path))}
          >
            <Undo2Icon size={13} />
          </SidebarAction>
        )}
        {changes.length > 0 && (
          <button
            type="button"
            onClick={onViewAll}
            className="cursor-pointer rounded-(--radius-xs) px-1.5 py-0.5 type-caption text-muted-ink hover:bg-hairline-soft hover:text-ink"
          >
            View all
          </button>
        )}
      </Section>
      {changesOpen && (
        <div className="min-h-0 flex-1 overflow-y-auto px-2">
          {changes.length > 0 ? (
            <VirtualRows
              rows={files}
              rowHeight={ROW_HEIGHT}
              rowKey={c => c.path}
              renderRow={renderRow}
            />
          ) : (
            <p className="px-2 py-1 type-small text-muted-ink">
              No changes yet.
            </p>
          )}
        </div>
      )}
      {log && (
        <>
          <Section
            title="Commits"
            count={log.commits.length}
            open={commitsOpen}
            onToggle={() => setCommitsOpen(o => !o)}
          >
            <SidebarAction
              aria-label="Refresh commits"
              title="Refresh"
              onClick={log.reload}
            >
              <RotateCwIcon size={13} />
            </SidebarAction>
          </Section>
          {commitsOpen && <Commits log={log} />}
        </>
      )}
    </div>
  );
}

/** A collapsible heading with a count, and its actions on the right. */
function Section({
  title,
  count,
  open,
  onToggle,
  children,
}: {
  title: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="flex h-8 shrink-0 items-center gap-0.5 px-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex min-w-0 flex-1 cursor-pointer items-center gap-1 px-2 text-left type-caption font-medium tracking-wide text-muted-soft uppercase hover:text-ink"
      >
        <ChevronRightIcon
          size={12}
          className={cn('shrink-0 transition-transform', open && 'rotate-90')}
        />
        {title}
        <span className="tabular-nums">{count}</span>
      </button>
      {children}
    </div>
  );
}

/** The branch's latest commits on a line, newest first, with the branch and the base marked where they point. */
function Commits({log}: {log: BranchLog}) {
  if (log.commits.length === 0)
    return (
      <p className="shrink-0 px-4 py-1 type-small text-muted-ink">
        No commits yet.
      </p>
    );

  return (
    <ol className="max-h-[45%] min-h-0 shrink-0 overflow-y-auto px-2 pb-3">
      {log.commits.map((c, i) => (
        <li
          key={c.hash}
          title={`${c.subject}\n${c.author}, ${new Date(c.time * 1000).toLocaleString()}\n${c.hash.slice(0, 7)}`}
          className="relative flex h-7 items-center gap-2 pr-2 pl-6 text-[13px]"
        >
          <span
            aria-hidden
            className={cn(
              'absolute left-[11.5px] w-px bg-muted-soft',
              i === 0 ? 'top-1/2' : 'top-0',
              i === log.commits.length - 1 ? 'bottom-1/2' : 'bottom-0',
            )}
          />
          <span
            aria-hidden
            className="absolute top-1/2 left-2 size-2 -translate-y-1/2 rounded-full border-[1.5px] border-muted-ink [background:var(--color-canvas)]"
          />
          <span className="min-w-0 flex-1 truncate text-body-strong">
            {c.subject}
          </span>
          {c.refs.map(r => (
            <span
              key={r}
              className="max-w-28 shrink-0 truncate rounded-(--radius-xs) bg-surface-card px-1.5 text-[11px] leading-[18px] text-muted-ink"
            >
              {r}
            </span>
          ))}
        </li>
      ))}
    </ol>
  );
}

/** The thread's branch and latest commits, loaded again after a commit, a push or a discard, or when asked. */
function useBranchLog(threadId: string | null, git: GitActions) {
  const [log, setLog] = useState<BranchLog | null>(null);
  const [reloads, setReloads] = useState(0);
  // Commits made outside the panel, by the agent or in a terminal, change the unpushed count.
  const unpushed = git.state?.unpushed;

  useEffect(() => {
    if (!threadId) return;
    let live = true;
    host.getBranchLog(threadId).then(
      l => live && setLog(l),
      () => live && setLog(null),
    );

    return () => {
      live = false;
    };
  }, [threadId, git.version, unpushed, reloads]);

  return threadId && log
    ? {...log, reload: () => setReloads(n => n + 1)}
    : null;
}
