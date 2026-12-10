import {projectBoardStages} from '@n8n-loop/protocol/host-api/board';
import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {ArchiveIcon, Columns3Icon, FileInputIcon} from 'lucide-react';
import {memo, useRef} from 'react';

import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {useFeatureFlag} from '@/features/feature-flags';
import {ProjectGlyph} from '@/features/projects';
import {archiveThreads} from '@/lib/archive';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

import {SidebarAction} from './sidebar-parts';
import {hasMark} from './thread-needs';
import {threadPlace} from './thread-place';
import {cancelThreadPrefetch, scheduleThreadPrefetch} from './thread-prefetch';
import {ThreadStatusMark} from './thread-row';

/** Compact state label and colour for a thread's second line, in a project column and on Home. */
function threadStatus(thread: ThreadSummary): {label: string; tone: string} {
  if (thread.status === 'running')
    return {label: 'Running', tone: 'text-muted-soft'};
  if (thread.status === 'waiting')
    return {label: 'Needs input', tone: 'font-medium text-attention-ink'};
  if (thread.failed) return {label: 'Failed', tone: 'font-medium text-danger'};
  if (thread.interrupted)
    return {label: 'Interrupted', tone: 'font-medium text-danger'};
  if (thread.unread) return {label: 'Finished', tone: 'text-muted-soft'};

  return {
    label: 'Idle',
    // Quietest subtitle on dark while staying above AA (~5.5:1); light stays at muted-soft.
    tone: 'text-muted-soft dark:text-[color-mix(in_oklch,var(--color-muted-soft)_86%,var(--color-floor))]',
  };
}

function importedSourceLabel(thread: ThreadSummary): string | null {
  const imported = thread.imported;
  if (!imported) return null;

  if (imported.source?.kind === 'agent-session')
    return imported.source.agent === 'claude' ? 'Claude Code' : 'Codex';

  return 'Imported';
}

/**
 * Title weight and colour: in a project column and on Home, titles stay regular weight except urgent rows; the selected
 * fill marks the active one.
 */
function threadTitleTone(
  quiet: boolean,
  active: boolean,
  needsYou: boolean,
): string {
  if (quiet) {
    if (active) return 'font-normal text-ink';
    if (needsYou) return 'font-semibold text-ink';

    return 'font-normal text-prose';
  }

  return cn(
    'text-muted-ink',
    active && 'text-ink',
    needsYou && 'font-medium text-ink',
  );
}

/**
 * A thread in the sidebar column. Its title, and under it: on Home its project icon (with the project name on hover)
 * and where it works, in the monospace the place headers use; inside a project its status, as its group header already
 * says where it works.
 * On the right, what it needs as a dot (its tooltip saying what), or its age when it needs nothing; on hover the
 * archive action shows beside it.
 * Memoized on the thread object so a busy workspace only re-renders the rows that changed.
 */
export const ThreadItem = memo(
  ThreadItemInner,
  (a, b) =>
    a.thread === b.thread &&
    a.active === b.active &&
    a.project === b.project &&
    a.showProject === b.showProject &&
    a.localBranch === b.localBranch &&
    a.finished === b.finished &&
    a.cloudBranch === b.cloudBranch &&
    a.nested === b.nested,
);

function ThreadItemInner({
  thread,
  active,
  project,
  showProject = false,
  localBranch = null,
  finished = null,
  cloudBranch = null,
  nested = false,
  onOpen,
}: {
  thread: ThreadSummary;
  active: boolean;
  project: Project | undefined;
  /** Across projects (Home): the project's icon (name on hover), then its place, on the second line. */
  showProject?: boolean;
  /** The branch Local has checked out, which names Local threads; null in a project without git. */
  localBranch?: string | null;
  /** Whether this thread's branch or worktree has been merged or deleted (Home only). */
  finished?: 'merged' | 'deleted' | null;
  /** The branch the project's cloud machine has checked out, which names Cloud threads; null when unknown. */
  cloudBranch?: string | null;
  /** Listed inside a project column: shows status on the second line instead of repeating the place. */
  nested?: boolean;
  onOpen?: () => void;
}) {
  const openRef = useRef(onOpen);
  openRef.current = onOpen;

  const open = () => {
    cancelThreadPrefetch(thread.id);
    openRef.current?.();
    void host.openThread(thread.id);
  };

  const place = nested
    ? null
    : threadPlace(thread, project, localBranch, cloudBranch);

  const mark = hasMark(thread);
  // Every mark but the spinner is something for you to see to (an answer, a restart, a finished turn), so its
  // title stands out; a running thread needs nothing yet, and the open one is lit by its row already.
  const needsYou = mark && thread.status !== 'running' && !active;
  const boardOn = useFeatureFlag('board');
  // Inside a project the second line says what the thread is doing; on Home it says where, and the mark's tooltip
  // says what.
  const state = threadStatus(thread);
  const status = nested ? state : null;
  const boardStageName =
    nested && boardOn && thread.board
      ? (projectBoardStages(project?.board).find(
          s => s.id === thread.board!.stageId,
        )?.name ?? thread.board.stageId)
      : null;

  const importedFrom = importedSourceLabel(thread);

  const rowTitle = [
    thread.title,
    project && showProject ? project.name : null,
    boardStageName ? `Board · ${boardStageName}` : null,
    importedFrom ? `Imported from ${importedFrom}` : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <li data-archive-row={thread.id}>
      <div
        data-active={active || undefined}
        className={cn(
          'group/row relative flex items-center rounded-(--radius-sm) transition-[background-color,opacity] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover',
          active && 'selected bg-selected hover:bg-selected',
          finished &&
            !active &&
            !needsYou &&
            'opacity-[0.52] hover:opacity-[0.92] focus-within:opacity-[0.92] motion-reduce:transition-none',
        )}
      >
        <button
          type="button"
          onClick={open}
          onMouseEnter={() => {
            if (!active) scheduleThreadPrefetch(thread.id);
          }}
          onMouseLeave={() => cancelThreadPrefetch(thread.id)}
          title={rowTitle}
          className="flex min-w-0 flex-1 cursor-pointer items-start gap-2 py-[7px] pr-1 pl-2 text-left outline-none focus-visible:outline-2 focus-visible:outline-focus-ring"
        >
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              className={cn(
                'truncate type-small',
                threadTitleTone(nested || showProject, active, needsYou),
              )}
            >
              {thread.title}
            </span>
            {(status ||
              boardStageName ||
              place ||
              importedFrom ||
              (showProject && project)) && (
              <span className="flex min-w-0 items-center gap-1.5 type-caption">
                {/* On Home, its project icon first (project name on hover), separated from the branch by a dot. */}
                {showProject && project && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span
                          className="inline-flex shrink-0 items-center justify-center rounded-[4px] text-muted-soft"
                          aria-label={project.name}
                        />
                      }
                    >
                      <ProjectGlyph icon={project.icon} size={12} />
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={5}>
                      {project.name}
                    </TooltipContent>
                  </Tooltip>
                )}
                {showProject && project && (place || importedFrom) && (
                  <span aria-hidden className="shrink-0 text-muted-soft">
                    ·
                  </span>
                )}
                {status && (
                  <span className={cn('shrink-0', status.tone)}>
                    {status.label}
                  </span>
                )}
                {status && boardStageName && (
                  <span aria-hidden className="shrink-0 text-muted-soft">
                    ·
                  </span>
                )}
                {boardStageName && (
                  <Tooltip>
                    <TooltipTrigger
                      render={
                        <span
                          className="group/board -mx-1 inline-flex min-w-0 items-center gap-1 rounded-(--radius-xs) px-1 py-px text-muted-ink transition-colors duration-(--duration-fast) hover:bg-hairline-soft hover:text-ink"
                          aria-label={`Board stage: ${boardStageName}`}
                        />
                      }
                    >
                      <Columns3Icon
                        size={10.5}
                        className="shrink-0 text-muted-soft transition-colors duration-(--duration-fast) group-hover/board:text-ink"
                      />
                      <span className="truncate">{boardStageName}</span>
                    </TooltipTrigger>
                    <TooltipContent side="top" sideOffset={5}>
                      Board · {boardStageName}
                    </TooltipContent>
                  </Tooltip>
                )}
                {(status || boardStageName) && importedFrom && (
                  <span aria-hidden className="shrink-0 text-muted-soft">
                    ·
                  </span>
                )}
                {importedFrom && (
                  <span className="inline-flex shrink-0 items-center gap-1 text-muted-soft">
                    <FileInputIcon size={10.5} className="shrink-0" />
                    <span>{importedFrom}</span>
                  </span>
                )}
                {importedFrom && place && (
                  <span aria-hidden className="shrink-0 text-muted-soft">
                    ·
                  </span>
                )}
                {/* Where it works, in the monospace the place headers use. */}
                {place && (
                  <span className="flex min-w-0 items-center gap-1 text-muted-soft">
                    <span className="flex shrink-0">{place.icon}</span>
                    <span
                      className={cn(
                        'truncate font-mono text-[11px] tracking-[0.01em]',
                        finished === 'deleted' &&
                          'line-through decoration-muted-soft/60',
                      )}
                    >
                      {place.label}
                    </span>
                    {finished && (
                      <span
                        className={cn(
                          'shrink-0 font-sans text-[10px] font-medium',
                          finished === 'merged'
                            ? 'text-unread'
                            : 'text-attention-ink',
                        )}
                      >
                        {finished === 'merged' ? 'Merged' : 'Deleted'}
                      </span>
                    )}
                  </span>
                )}
              </span>
            )}
          </span>
        </button>
        {/* Right-hand slot: dot or age stays in place; on hover the archive action overlays beside it so the title and
            Merged/Deleted tag never shift. */}
        <span className="relative flex shrink-0 items-center self-stretch pr-2">
          <span
            className={cn(
              'sr-only group-hover/row:not-sr-only group-has-[:focus-visible]/row:not-sr-only',
              'group-hover/row:absolute group-hover/row:inset-y-0 group-hover/row:right-full group-hover/row:flex group-hover/row:items-center group-hover/row:pr-1 group-hover/row:pl-4',
              'group-has-[:focus-visible]/row:absolute group-has-[:focus-visible]/row:inset-y-0 group-has-[:focus-visible]/row:right-full group-has-[:focus-visible]/row:flex group-has-[:focus-visible]/row:items-center group-has-[:focus-visible]/row:pr-1 group-has-[:focus-visible]/row:pl-4',
              active
                ? 'bg-[linear-gradient(to_right,transparent,var(--color-selected)_14px),linear-gradient(to_right,transparent,var(--color-canvas)_14px)]'
                : 'bg-[linear-gradient(to_right,transparent,var(--color-floor-hover)_14px),linear-gradient(to_right,transparent,var(--color-canvas)_14px)]',
            )}
          >
            <SidebarAction
              onClick={() => void archiveThreads([thread.id])}
              title="Archive"
              aria-label="Archive thread"
            >
              <ArchiveIcon size={12} />
            </SidebarAction>
          </span>
          {/* One slot for the dot and the age, right-aligned. */}
          <span className={cn('flex justify-end', mark && 'pr-0.5')}>
            {mark ? (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      className="flex size-4 items-center justify-center"
                      aria-label={state.label}
                    />
                  }
                >
                  <ThreadStatusMark thread={thread} titled={false} />
                </TooltipTrigger>
                <TooltipContent side="right">
                  <span className={state.tone}>{state.label}</span>
                </TooltipContent>
              </Tooltip>
            ) : (
              // The quietest text on the row. Light themes keep muted-soft, already near the WCAG AA floor; dark has
              // room, so the age leans 10% toward the floor (about 6.5:1, 4.8:1 on a hovered row). Never opacity.
              <span className="type-caption text-muted-soft tabular-nums dark:text-[color-mix(in_oklch,var(--color-muted-soft)_90%,var(--color-floor))]">
                {relativeTime(thread.updatedAt)}
              </span>
            )}
          </span>
        </span>
      </div>
    </li>
  );
}
