import type {
  BranchStatus,
  GitJob,
  ThreadSummary,
} from '@n8n-loop/protocol/host-api/types';
import {
  ClockIcon,
  CloudIcon,
  FileDiffIcon,
  GitBranchIcon,
  GitForkIcon,
  GitMergeIcon,
  LaptopIcon,
} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {
  AlertIcon,
  CheckIcon,
  ChevronRightIcon,
  ComposeIcon,
  MoreIcon,
  SpinnerIcon,
} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {cn} from '@/lib/utils';

import {sideNeed} from './machine-switch';
import {hasConflicts} from './place-format';
import {
  SidebarAction,
  SidebarMeta,
  SidebarRow,
  SidebarRowActions,
} from './sidebar-parts';

/**
 * A place's row: Local or a worktree, its name, the branch it has checked out and how it stands, with its actions on
 * hover. Local and worktrees look alike on purpose: both are places threads work in.
 */
export function PlaceHeader({
  kind,
  name,
  title,
  tooltip,
  branch,
  removing,
  renaming,
  onRename,
  onStartRename,
  status,
  base,
  merged,
  problem,
  menu,
  onNewThread,
  onConflicts,
  folded = false,
  onToggleFold,
  threads = [],
  jobs = [],
}: {
  kind: 'local' | 'worktree' | 'cloud';
  name: string;
  /** Shown in place of the name, with a branch icon: Local's branch picker when all its repositories share a branch. */
  title?: ReactNode;
  tooltip: string;
  /** The branch, on a line under the name: Local's picker, or a worktree's label. */
  branch: ReactNode;
  /** It's being removed: shown in place of the branch (folded or not), and its badges and actions step aside. */
  removing?: ReactNode;
  /** The name is being edited in place. */
  renaming?: boolean;
  /** The new name, or null when editing was cancelled. */
  onRename?: (name: string | null) => void;
  onStartRename?: () => void;
  status?: BranchStatus;
  /** What it is measured against for ahead and behind, if anything. */
  base: string | null;
  merged: boolean;
  problem?: string | null;
  menu: ReactNode;
  onNewThread: () => void;
  onConflicts?: () => void;
  /** Only the header shows: its threads are hidden, but for the open one. */
  folded?: boolean;
  onToggleFold?: () => void;
  /** The place's threads, for a folded place's count and dot. */
  threads?: ThreadSummary[];
  /** Git changes waiting to run in the place. */
  jobs?: GitJob[];
}): ReactNode {
  const [draft, setDraft] = useState(name);
  const need = folded ? sideNeed(threads) : null;
  const Icon = title
    ? GitBranchIcon
    : kind === 'local'
      ? LaptopIcon
      : kind === 'cloud'
        ? CloudIcon
        : GitForkIcon;

  const trouble = problem ?? (status?.missing ? 'Folder missing' : null);
  // The branch gets its own line, so neither it nor the name squeezes the other. Renaming keeps the row one line.
  const twoLines = !!removing || (!!branch && !renaming && !folded);

  return (
    <SidebarRow header className={cn(twoLines && 'h-auto min-h-[42px]')}>
      <div
        className={cn(
          'flex h-full min-w-0 flex-1 gap-1.5 pr-2 pl-[4px] type-small text-body-strong',
          twoLines ? 'items-start py-[3px]' : 'items-center',
        )}
      >
        {onToggleFold ? (
          // The place's icon turns into a chevron on hover: a click folds or unfolds its threads.
          <button
            type="button"
            className="group/fold flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-xs) text-muted-ink hover:bg-hairline-soft hover:text-ink"
            title={folded ? `Show ${name}'s threads` : `Fold ${name}'s threads`}
            aria-label={folded ? `Unfold ${name}` : `Fold ${name}`}
            aria-expanded={!folded}
            onClick={onToggleFold}
          >
            <Icon size={12} className="group-hover/row:hidden" />
            <ChevronRightIcon
              size={11}
              className={cn(
                'hidden transition-[rotate] duration-(--duration-fast) group-hover/row:block',
                !folded && 'rotate-90',
              )}
            />
          </button>
        ) : (
          <span
            className="flex size-5 shrink-0 items-center justify-center text-muted-ink"
            title={tooltip}
          >
            <Icon size={12} />
          </span>
        )}
        {renaming ? (
          <input
            className="mr-1 h-6 min-w-0 flex-1 rounded-(--radius-xs) border border-hairline-strong bg-surface px-1 type-small text-ink outline-3 outline-focus-ring outline-solid"
            aria-label="Worktree name"
            value={draft}
            // Renaming starts from an explicit action, so the field should take focus.
            autoFocus
            onFocus={e => {
              setDraft(name);
              e.currentTarget.select();
            }}
            onChange={e => setDraft(e.target.value)}
            onBlur={() => onRename?.(draft.trim() || null)}
            onKeyDown={e => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') onRename?.(null);
            }}
          />
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">
            <div
              className={cn(
                'flex h-5 min-w-0 items-center gap-1.5',
                removing && 'text-muted-ink',
              )}
            >
              {title ? (
                title
              ) : onStartRename ? (
                <button
                  type="button"
                  className="min-w-0 shrink cursor-default truncate text-left font-medium"
                  title={`${tooltip}\nDouble-click to rename.`}
                  onDoubleClick={onStartRename}
                >
                  {name}
                </button>
              ) : (
                <span
                  className="min-w-0 shrink truncate font-medium"
                  title={tooltip}
                >
                  {name}
                </span>
              )}
              {!removing && <QueuedMark jobs={jobs} />}
              <span className="flex-1" />
              {removing ? null : trouble ? (
                <ProblemMark text={trouble} />
              ) : folded ? (
                <>
                  {need && (
                    <span
                      className={cn('size-1.5 shrink-0 rounded-full', need.dot)}
                      title={need.text}
                    />
                  )}
                  {threads.length > 0 && (
                    <span
                      className="shrink-0 type-caption font-normal text-muted-soft tabular-nums"
                      title={`${threads.length} ${threads.length === 1 ? 'thread' : 'threads'}`}
                    >
                      {threads.length}
                    </span>
                  )}
                </>
              ) : (
                status && <Badges status={status} base={base} merged={merged} />
              )}
              {!removing && (
                <ConflictBadge
                  status={status}
                  label={name}
                  onConflicts={onConflicts}
                />
              )}
            </div>
            {removing || (!folded && branch)}
          </div>
        )}
      </div>
      {/* Beside the name only, so a place with a line per repository keeps those lines readable on hover. */}
      {!renaming && !removing && (
        <SidebarRowActions header className="inset-y-auto top-[3px] h-5">
          <DropdownMenu>
            <DropdownMenuTrigger
              render={
                <SidebarAction
                  title={`${name} actions`}
                  aria-label={`Actions for ${name}`}
                />
              }
            >
              <MoreIcon size={14} />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              sideOffset={6}
              className="min-w-56"
            >
              {menu}
            </DropdownMenuContent>
          </DropdownMenu>
          <SidebarAction
            onClick={onNewThread}
            title={`New thread in ${name}`}
            aria-label={`New thread in ${name}`}
          >
            <ComposeIcon size={14} />
          </SidebarAction>
        </SidebarRowActions>
      )}
    </SidebarRow>
  );
}

/** A problem with a place's folder, as a mark on its row; the words are in its tooltip. */
function ProblemMark({text}: {text: string}) {
  return (
    <span
      className="flex shrink-0 items-center text-attention-ink"
      title={text}
      role="img"
      aria-label={text}
    >
      <AlertIcon size={12} />
    </span>
  );
}

/** A place's conflicts, as a badge that opens the page to resolve them. The row's actions cover it on hover. */
function ConflictBadge({
  status,
  label,
  onConflicts,
}: {
  status?: BranchStatus;
  label: string;
  onConflicts?: () => void;
}) {
  if (!status || !hasConflicts(status)) return null;

  return (
    <button
      type="button"
      title={
        status.conflicts
          ? `${status.conflicts} ${status.conflicts === 1 ? 'file has' : 'files have'} conflicts. Resolve them`
          : 'A merge is waiting to be finished'
      }
      aria-label={`Resolve conflicts in ${label}`}
      disabled={!onConflicts}
      onClick={onConflicts}
      className="flex shrink-0 cursor-pointer items-center gap-0.5 rounded-(--radius-xs) px-1 type-caption text-attention-ink tabular-nums hover:bg-hairline-soft"
    >
      <GitMergeIcon size={11} />
      {status.conflicts || '!'}
    </button>
  );
}

/**
 * Beside a place's name: a clock while git changes wait for its threads (with their count when there are several), or
 * a spinner while one runs. Kept by the name rather than with the badges, so its count can't read as part of theirs.
 */
function QueuedMark({jobs}: {jobs: GitJob[]}) {
  if (jobs.length === 0) return null;
  const running = jobs.some(j => j.running);

  return (
    <SidebarMeta
      title={`${running ? 'Running' : 'Waiting to run'}: ${jobs.map(j => j.label).join(', ')}`}
      className="flex items-center gap-0.5"
    >
      {running ? (
        <SpinnerIcon size={11} className="shrink-0" />
      ) : (
        <ClockIcon size={11} className="shrink-0" />
      )}
      {jobs.length > 1 && jobs.length}
    </SidebarMeta>
  );
}

/** Uncommitted files, or a check once all its work is in its base. */
function Badges({
  status,
  base,
  merged,
}: {
  status: BranchStatus;
  base: string | null;
  merged: boolean;
}) {
  if (status.missing) return null;
  if (merged)
    return (
      <SidebarMeta
        title={`Merged into ${base ?? 'its base branch'}`}
        className="flex items-center"
      >
        <CheckIcon size={11} />
      </SidebarMeta>
    );

  return (
    <span className="flex shrink-0 items-center gap-1.5">
      {status.dirty > 0 && (
        <SidebarMeta
          title={`${status.dirty} ${status.dirty === 1 ? 'file has' : 'files have'} uncommitted changes`}
          className="flex items-center gap-0.5"
        >
          <FileDiffIcon size={11} className="text-attention-ink" />
          {status.dirty}
        </SidebarMeta>
      )}
    </span>
  );
}
