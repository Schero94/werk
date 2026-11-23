import type {
  BranchLog,
  BranchPr,
  LogCommit,
} from '@n8n-loop/protocol/host-api/types';
import {
  ArrowUpRightIcon,
  CheckIcon,
  FileIcon,
  FileMinusIcon,
  FilePlusIcon,
  GitMergeIcon,
  GitPullRequestClosedIcon,
  GitPullRequestDraftIcon,
  GitPullRequestIcon,
  MessageSquareIcon,
  RotateCwIcon,
  Undo2Icon,
} from 'lucide-react';
import {useEffect, useMemo, useState} from 'react';

import {oneOf, useStoredState} from '@/app/use-stored-state';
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

/** A file's status is its icon, so the row needs no letter column. */
const STATUS: Record<
  FileStatus,
  {icon: typeof FileIcon; label: string; className: string}
> = {
  new: {icon: FilePlusIcon, label: 'Added', className: 'text-success-ink'},
  modified: {icon: FileIcon, label: 'Modified', className: 'text-muted-soft'},
  deleted: {icon: FileMinusIcon, label: 'Deleted', className: 'text-error-ink'},
};

type Tab = 'changes' | 'commits';
const isTab = oneOf<Tab>(['changes', 'commits']);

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
  // Kept across threads and restarts; commits first, as the files are a click away on the Changes page too.
  const [stored, setTab] = useStoredState<Tab>(
    'rokura.changes.tab',
    'commits',
    isTab,
  );

  const [note, setNote] = useState<string | null>(null);
  const log = useBranchLog(threadId, git);
  const pr = useBranchPr(threadId, log?.branch ?? null, git.version);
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
      <div className="group/file flex h-full items-center gap-1.5 rounded-(--radius-sm) pr-2 pl-2 transition-colors duration-(--duration-fast) hover:bg-floor-hover">
        <button
          type="button"
          onClick={() => onOpen(path)}
          className={cn(
            'flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left',
            seen ? 'text-muted-ink' : 'text-body-strong',
          )}
        >
          <StatusIcon status={status} />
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
        <LineStat additions={stats.additions} deletions={stats.deletions} />
      </div>
    );
  };

  // Outside git there are no commits, so only the files show.
  const tab: Tab = log ? stored : 'changes';

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {log && (
        <div className="shrink-0 px-4 pb-4">
          <p
            className="truncate type-body font-medium text-ink"
            title={log.branch ?? 'Detached HEAD'}
          >
            {log.branch ?? 'Detached HEAD'}
          </p>
          {log.base && log.base !== log.branch && (
            <p className="mt-0.5 truncate type-caption text-muted-soft">
              {standing(log)}
            </p>
          )}
          {pr && <PrLink pr={pr} />}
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
      <div className="flex h-8 shrink-0 items-center gap-1 px-3 pb-1">
        {log ? (
          <div
            role="tablist"
            className="flex rounded-(--radius-sm) bg-floor-hover p-0.5"
          >
            <TabButton
              selected={tab === 'changes'}
              onSelect={() => setTab('changes')}
              label="Changes"
              count={changes.length}
            />
            <TabButton
              selected={tab === 'commits'}
              onSelect={() => setTab('commits')}
              label="Commits"
            />
          </div>
        ) : (
          <p className="px-1 type-small font-medium text-ink">
            Changes{' '}
            <span className="font-normal text-muted-soft tabular-nums">
              {changes.length}
            </span>
          </p>
        )}
        <span className="flex-1" />
        {tab === 'changes' && changes.length > 0 && (
          <>
            {canDiscard && (
              <SidebarAction
                aria-label="Discard all changes"
                title="Discard all changes"
                onClick={() => void discard(changes.map(c => c.path))}
              >
                <Undo2Icon size={13} />
              </SidebarAction>
            )}
            <button
              type="button"
              onClick={onViewAll}
              className="cursor-pointer rounded-(--radius-xs) px-1.5 py-0.5 type-caption text-muted-ink hover:bg-hairline-soft hover:text-ink"
            >
              View all
            </button>
          </>
        )}
        {tab === 'commits' && log && (
          <SidebarAction
            aria-label="Refresh commits"
            title="Refresh"
            onClick={log.reload}
          >
            <RotateCwIcon size={13} />
          </SidebarAction>
        )}
      </div>
      {tab === 'changes' ? (
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pt-1 pb-3">
          {changes.length > 0 ? (
            <>
              <VirtualRows
                rows={files}
                rowHeight={ROW_HEIGHT}
                rowKey={c => c.path}
                renderRow={renderRow}
              />
              <p className="flex items-center gap-2 px-2 pt-2 type-caption text-muted-soft">
                {changes.length === 1 ? '1 file' : `${changes.length} files`}
                <LineStat additions={additions} deletions={deletions} />
              </p>
            </>
          ) : (
            <p className="px-2 py-1 type-small text-muted-ink">
              No changes yet.
            </p>
          )}
        </div>
      ) : (
        log && <Commits log={log} />
      )}
    </div>
  );
}

/** One side of the Changes / Commits switch. */
function TabButton({
  selected,
  onSelect,
  label,
  count,
}: {
  selected: boolean;
  onSelect: () => void;
  label: string;
  count?: number;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={selected}
      onClick={onSelect}
      className={cn(
        'flex cursor-pointer items-center gap-1.5 rounded-(--radius-xs) px-2.5 py-0.5 type-caption font-medium transition-colors duration-(--duration-fast)',
        selected
          ? 'bg-canvas text-ink shadow-xs'
          : 'text-muted-ink hover:text-ink',
      )}
    >
      {label}
      {count !== undefined && (
        <span className="font-normal text-muted-soft tabular-nums">
          {count}
        </span>
      )}
    </button>
  );
}

const PR_STATE: Record<
  BranchPr['state'],
  {icon: typeof GitPullRequestIcon; label?: string}
> = {
  open: {icon: GitPullRequestIcon},
  draft: {icon: GitPullRequestDraftIcon, label: 'Draft'},
  merged: {icon: GitMergeIcon, label: 'Merged'},
  closed: {icon: GitPullRequestClosedIcon, label: 'Closed'},
};

/** The branch's pull request as a small card that opens it on GitHub, with its number and state under the title. */
function PrLink({pr}: {pr: BranchPr}) {
  const {icon: Icon, label} = PR_STATE[pr.state];

  return (
    <a
      href={pr.url}
      target="_blank"
      rel="noreferrer"
      title={`${pr.title}\n${pr.url}`}
      className="group/pr mt-3 flex items-center gap-2.5 rounded-(--radius-sm) border border-hairline-soft px-2.5 py-2 transition-colors duration-(--duration-fast) hover:bg-floor-hover"
    >
      <Icon size={15} className="shrink-0 text-muted-ink" />
      <span className="min-w-0 flex-1">
        <span className="block truncate type-small text-body-strong">
          {pr.title}
        </span>
        <span className="block truncate type-caption text-muted-soft tabular-nums">
          #{pr.number}
          {label && ` · ${label}`}
        </span>
      </span>
      <ArrowUpRightIcon
        size={14}
        aria-hidden
        className="mt-0.5 shrink-0 text-muted-soft opacity-0 transition-opacity group-hover/pr:opacity-100"
      />
    </a>
  );
}

function StatusIcon({status}: {status: FileStatus | undefined}) {
  const {icon: Icon, label, className} = STATUS[status ?? 'modified'];

  return (
    <Icon
      size={14}
      strokeWidth={1.5}
      aria-label={status ? label : undefined}
      className={cn('shrink-0', className)}
    />
  );
}

/** Only the numbers that say something: a file with nothing removed shows just its additions. */
function LineStat({
  additions,
  deletions,
}: {
  additions: number;
  deletions: number;
}) {
  return (
    <span className="shrink-0 font-mono text-[12px] tabular-nums">
      {(additions > 0 || deletions === 0) && (
        <span className="text-diff-insert-ink">+{additions}</span>
      )}
      {additions > 0 && deletions > 0 && ' '}
      {deletions > 0 && (
        <span className="text-diff-delete-ink">−{deletions}</span>
      )}
    </span>
  );
}

/** How the branch stands against its base, in words: "4 to push · origin/main". */
function standing(log: BranchLog): string {
  const parts = [
    log.behind > 0 && `${log.behind} to pull`,
    log.ahead > 0 && `${log.ahead} to push`,
  ].filter(Boolean);

  return parts.length
    ? `${parts.join(' · ')} · ${log.base}`
    : `Up to date with ${log.base}`;
}

/** A short age for a commit: 4m, 3h, 2d. */
function age(time: number): string {
  const minutes = Math.max(1, Math.round((Date.now() / 1000 - time) / 60));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;

  return `${Math.round(hours / 24)}d`;
}

/**
 * The branch's latest commits, newest first, split where the base points: the ones not pushed yet above, the ones
 * already on the base below in quieter text.
 */
function Commits({log}: {log: BranchLog}) {
  if (log.commits.length === 0)
    return (
      <p className="shrink-0 px-4 py-1 type-small text-muted-ink">
        No commits yet.
      </p>
    );

  const {base} = log;
  const tracked = base !== null && base !== log.branch;
  let split = 0;

  if (tracked) {
    const atBase = log.commits.findIndex(c => c.refs.includes(base));
    // The base can sit past the commits loaded, or off the branch when it has moved on; then the ahead count says.
    split = atBase >= 0 ? atBase : Math.min(log.ahead, log.commits.length);
  }

  const pushed = log.commits.slice(split);

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
      {split > 0 && (
        <>
          <CommitGroup label={`Not pushed · ${split}`} />
          <ol>
            {log.commits.slice(0, split).map(c => (
              <CommitRow key={c.hash} commit={c} />
            ))}
          </ol>
        </>
      )}
      {pushed.length > 0 && (
        <>
          {tracked && <CommitGroup label={`On ${log.base}`} />}
          <ol>
            {pushed.map(c => (
              <CommitRow key={c.hash} commit={c} pushed={tracked} />
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

function CommitGroup({label}: {label: string}) {
  return (
    <p className="truncate px-2 pt-1 pb-1 text-[12px] text-muted-soft not-first:pt-4">
      {label}
    </p>
  );
}

function CommitRow({commit: c, pushed}: {commit: LogCommit; pushed?: boolean}) {
  return (
    <li
      title={`${c.subject}\n${c.author}, ${new Date(c.time * 1000).toLocaleString()}\n${c.hash.slice(0, 7)}`}
      className="flex h-7 items-center gap-3 rounded-(--radius-sm) px-2 text-[13px] hover:bg-floor-hover"
    >
      <span
        className={cn(
          'min-w-0 flex-1 truncate',
          pushed ? 'text-muted-soft' : 'text-body-strong',
        )}
      >
        {c.subject}
      </span>
      <span className="shrink-0 text-[12px] text-muted-soft tabular-nums">
        {age(c.time)}
      </span>
    </li>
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

/** The branch's pull request, asked for again when the branch changes or after a commit or push. */
function useBranchPr(
  threadId: string | null,
  branch: string | null,
  version: number,
) {
  const [pr, setPr] = useState<{branch: string; pr: BranchPr} | null>(null);

  useEffect(() => {
    if (!threadId || !branch) return;
    let live = true;
    host.getBranchPr(threadId).then(
      p => live && setPr(p && {branch, pr: p}),
      () => live && setPr(null),
    );

    return () => {
      live = false;
    };
  }, [threadId, branch, version]);

  // A pull request from the branch before a switch isn't this one's.
  return pr && pr.branch === branch ? pr.pr : null;
}
