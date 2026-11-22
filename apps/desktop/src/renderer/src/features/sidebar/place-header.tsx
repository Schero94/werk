import type {
  BranchStatus,
  GitJob,
  ThreadSummary,
} from '@n8n-loop/protocol/host-api/types';
import {
  CloudIcon,
  FileDiffIcon,
  GitBranchIcon,
  GitForkIcon,
  GitMergeIcon,
  LaptopIcon,
  MessageSquareIcon,
} from 'lucide-react';
import {type ReactNode, useState} from 'react';

import {AlertIcon, CheckIcon, MoreIcon} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {type Activity, ActivityLine} from './activity-line';
import {hasConflicts} from './place-format';
import {
  SidebarAction,
  SidebarMeta,
  SidebarRow,
  SidebarRowActions,
} from './sidebar-parts';
import {neediest, sideNeed} from './thread-needs';

/**
 * A place's row: Local or a worktree, its name, the branch it has checked out and how it stands, with its actions on
 * hover. Local and worktrees look alike on purpose: both are places threads work in. Its threads aren't listed: the
 * title bar's thread menu lists them. The row says how many there are and, as a dot, the most urgent thing they need.
 * A click on the row starts a new thread there; a click on the dot opens the thread that needs you.
 */
export function PlaceHeader({
  kind,
  name,
  title,
  tooltip,
  branch,
  pending: removing,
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
  active = false,
  onOpenThread,
  threads = [],
  activity = null,
  jobs = [],
  iconPicker,
}: {
  kind: 'local' | 'worktree' | 'cloud' | 'folder';
  name: string;
  /** Shown in place of the name, with a branch icon: Local's branch when all its repositories share one. */
  title?: ReactNode;
  tooltip: string;
  /** The branch, on a line under the name: Local's picker, or a worktree's label. */
  branch: ReactNode;
  /** It's being made or removed: shown in place of the branch, and its badges, actions and clicks step aside. */
  pending?: ReactNode;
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
  /** What a click on the row does: starts a new thread in the place. */
  onNewThread: () => void;
  onConflicts?: () => void;
  /** The new thread view is open in this place. */
  active?: boolean;
  /** Called when the dot opens one of the place's threads, after it's asked to open. */
  onOpenThread?: () => void;
  /** The place's threads, for its count and dot. */
  threads?: ThreadSummary[];
  /** The git change running in the place, started from the sidebar. */
  activity?: Activity | null;
  /** Git changes queued in the place, waiting for its threads or running. */
  jobs?: GitJob[];
  /**
   * Turns the row's icon into a button: Local's branch picker, or a place's git actions. Given the icon, it returns the
   * picker drawn with it as its trigger.
   */
  iconPicker?: (icon: ReactNode) => ReactNode;
}): ReactNode {
  const [draft, setDraft] = useState(name);
  const need = sideNeed(threads);
  const needy = neediest(threads);
  const Icon = title
    ? GitBranchIcon
    : kind === 'local'
      ? LaptopIcon
      : kind === 'cloud'
        ? CloudIcon
        : kind === 'folder'
          ? MessageSquareIcon
          : GitForkIcon;

  const trouble = problem ?? (status?.missing ? 'Folder missing' : null);
  const doing = !removing && !renaming && (
    <Doing activity={activity} jobs={jobs} />
  );

  // The branch and what's happening get their own lines, so neither they nor the name squeeze each other. Renaming
  // keeps the row one line.
  const twoLines =
    !!removing || (!renaming && (!!branch || !!activity || jobs.length > 0));

  return (
    <SidebarRow
      active={active}
      className={cn('mb-px h-[30px]', twoLines && 'h-auto min-h-[42px]')}
    >
      {/* A click on the row starts a new thread in the place; its own controls (branch picker, badges) keep theirs.
      The keyboard reaches the same through the name's button. */}
      <div
        role="presentation"
        className={cn(
          'flex h-full min-w-0 flex-1 gap-2 px-2 type-small text-body-strong',
          twoLines ? 'items-start py-[3px]' : 'items-center',
          !renaming && !removing && 'cursor-pointer',
        )}
        title={renaming || removing ? undefined : `New thread in ${name}`}
        onClick={e => {
          // A double-click renames a worktree; it shouldn't also start two threads.
          if (renaming || removing || e.detail > 1) return;
          const control = (e.target as Element).closest(
            'button:not([data-place-name]), input, a, [role=button], [role=combobox], [aria-haspopup]',
          );

          if (control && e.currentTarget.contains(control)) return;

          onNewThread();
        }}
      >
        <span
          className={cn(
            'flex h-5 w-4 shrink-0 items-center justify-center',
            active ? 'text-ink' : 'text-muted-ink',
          )}
          title={tooltip}
        >
          {iconPicker && !renaming && !removing ? (
            iconPicker(<Icon size={14} />)
          ) : (
            <Icon size={14} />
          )}
        </span>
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
              {onStartRename ? (
                <button
                  type="button"
                  data-place-name
                  className="min-w-0 shrink cursor-pointer truncate text-left"
                  title={`${tooltip}\nDouble-click to rename.`}
                  onDoubleClick={onStartRename}
                >
                  {name}
                </button>
              ) : (
                // A button so the keyboard reaches the row's click too; the row does what the click does.
                <button
                  type="button"
                  data-place-name
                  className="min-w-0 shrink cursor-pointer truncate text-left"
                  title={tooltip}
                >
                  {title ?? name}
                </button>
              )}
              <span className="flex-1" />
              {/* On the right, like a project's: a click opens the thread that needs you. */}
              {!removing && need && needy && (
                <button
                  type="button"
                  data-need
                  className="relative z-10 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-hairline-soft"
                  title={`Open ${needy.title}: ${need.text}`}
                  aria-label={`Open ${needy.title}, ${need.text}`}
                  onClick={() => {
                    onOpenThread?.();
                    void host.openThread(needy.id);
                  }}
                >
                  <span className={need.dot} />
                </button>
              )}
              {removing ? null : trouble ? (
                <ProblemMark text={trouble} />
              ) : (
                SHOW_COUNTS &&
                status && <Badges status={status} base={base} merged={merged} />
              )}
              {SHOW_COUNTS && !removing && threads.length > 0 && (
                <SidebarMeta
                  title={`${threads.length} ${threads.length === 1 ? 'thread' : 'threads'}`}
                >
                  {threads.length}
                </SidebarMeta>
              )}
              {!removing && (
                <ConflictBadge
                  status={status}
                  label={name}
                  onConflicts={onConflicts}
                />
              )}
            </div>
            {removing || (
              <>
                {doing}
                {branch}
              </>
            )}
          </div>
        )}
      </div>
      {/* Beside the name only, so a place with a line per repository keeps those lines readable on hover. */}
      {!renaming && !removing && (
        // The buttons are 24px: centred in a one-line row, and on the name's line (3px pad + 20px line) in a two-line one.
        <SidebarRowActions
          className={cn(twoLines && 'inset-y-auto top-px h-6')}
        >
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

/** Temporarily off: the uncommitted-files badge and thread count on the right of each place's header. */
const SHOW_COUNTS = false;

/**
 * Under a place's name: the git change running there, or the queued ones, a spinner while one runs and a clock while
 * they wait for the place's threads to finish their turns.
 */
function Doing({
  activity,
  jobs,
}: {
  activity: Activity | null;
  jobs: GitJob[];
}): ReactNode {
  if (activity)
    return <ActivityLine text={activity.text} title={activity.title} />;

  const first = jobs[0];
  if (!first) return null;
  const running = jobs.find(j => j.running);
  const more = jobs.length > 1 ? ` +${jobs.length - 1}` : '';
  const waiting = jobs.filter(j => !j.running).map(j => j.label);

  return (
    <ActivityLine
      text={
        running ? `${running.label}…${more}` : `${first.label} · waiting${more}`
      }
      title={running ? `Running: ${running.label}` : 'Waiting to run'}
      waiting={!running}
      lines={running ? waiting.map(l => `Then: ${l}`) : waiting}
      note="Git changes wait for the threads here to finish their turns, so no files change under an agent."
    />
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
