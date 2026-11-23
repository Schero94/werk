import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {
  ArchiveIcon,
  CloudIcon,
  FolderIcon,
  GitBranchIcon,
  GitForkIcon,
  LaptopIcon,
} from 'lucide-react';
import {memo, type ReactNode, useRef} from 'react';

import {ProjectGlyph} from '@/features/projects';
import {archiveThreads} from '@/lib/archive';
import {host} from '@/lib/host';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

import {SidebarAction} from './sidebar-parts';
import {hasMark} from './thread-needs';
import {ThreadStatusMark} from './thread-row';

/**
 * Where a thread works, as its row's second line says it: the worktree's name, Cloud, the branch Local has checked
 * out. In a project without git (`localBranch` null), Home names its folder so its rows keep two lines beside
 * git projects' (`folder`); a project's own column leaves the line out, as every row there would say the same.
 */
function threadPlace(
  thread: ThreadSummary,
  project: Project | undefined,
  localBranch: string | null,
  folder: boolean,
): {icon: ReactNode; label: string} | null {
  if (thread.worktreeId) {
    const w = project?.worktrees.find(x => x.id === thread.worktreeId);

    return {
      icon: <GitForkIcon size={12} />,
      label: w?.name ?? 'Worktree',
    };
  }

  if (thread.placement === 'cloud')
    return {icon: <CloudIcon size={12} />, label: 'Cloud'};

  // As the worktree list draws Local: by its branch with the branch icon, or as Local on the laptop when unknown.
  if (!localBranch) {
    if (!folder) return null;

    const path = project?.sources.find(s => s.kind === 'folder')?.path;
    const label = path?.split(/[\\/]/).findLast(Boolean) ?? project?.name;

    return label ? {icon: <FolderIcon size={12} />, label} : null;
  }

  return {
    icon:
      localBranch === 'Local' ? (
        <LaptopIcon size={12} />
      ) : (
        <GitBranchIcon size={12} />
      ),
    label: localBranch,
  };
}

/**
 * A thread in the sidebar column. Its title, and under it where it works; across projects (Home), its
 * project's icon to the left. On the right, what it needs as a dot, or its age when it needs nothing; on
 * hover the archive action shows beside it. Memoized on the thread object so a busy workspace only re-renders
 * the rows that changed.
 */
export const ThreadItem = memo(
  ThreadItemInner,
  (a, b) =>
    a.thread === b.thread &&
    a.active === b.active &&
    a.project === b.project &&
    a.showProject === b.showProject &&
    a.localBranch === b.localBranch &&
    a.nested === b.nested,
);

function ThreadItemInner({
  thread,
  active,
  project,
  showProject = false,
  localBranch = null,
  nested = false,
  onOpen,
}: {
  thread: ThreadSummary;
  active: boolean;
  project: Project | undefined;
  /** Across projects (Home): the project's icon to the left of the title and its place. */
  showProject?: boolean;
  /** The branch Local has checked out, which names Local threads; null in a project without git. */
  localBranch?: string | null;
  /** Listed under its place's row: one line, its title in line with the place's name, as the row says where it works. */
  nested?: boolean;
  onOpen?: () => void;
}) {
  const openRef = useRef(onOpen);
  openRef.current = onOpen;

  const open = () => {
    openRef.current?.();
    void host.openThread(thread.id);
  };

  const place = nested
    ? null
    : threadPlace(thread, project, localBranch, showProject);

  const mark = hasMark(thread);
  // Every mark but the spinner is something for you to see to (an answer, a restart, a finished turn), so its
  // title stands out; a running thread needs nothing yet, and the open one is lit by its row already.
  const needsYou = mark && thread.status !== 'running' && !active;

  return (
    <li>
      <div
        data-active={active || undefined}
        className={cn(
          'group/row relative flex items-center rounded-(--radius-sm) transition-[background-color] duration-(--duration-fast) ease-(--ease-out) hover:bg-floor-hover',
          active && 'selected bg-selected hover:bg-selected',
        )}
      >
        <button
          type="button"
          onClick={open}
          title={
            project && showProject
              ? `${thread.title} · ${project.name}`
              : thread.title
          }
          className={cn(
            'flex min-w-0 flex-1 cursor-pointer items-start gap-2 pr-1 text-left outline-none focus-visible:outline-2 focus-visible:outline-focus-ring',
            // Nested, the title sits a short step in from its place's name (8px), close enough to read as its own.
            nested ? 'py-[5px] pl-5' : 'py-[7px] pl-2',
          )}
        >
          {/* The project's icon sits level with the title; the place line lines up under the title. */}
          {showProject && project && (
            <span className="flex h-5 shrink-0 items-center">
              <ProjectGlyph icon={project.icon} size={14} />
            </span>
          )}
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span
              className={cn(
                'truncate type-small',
                // Under a place, titles sit between the place's name and the age: a step below muted-ink so the
                // name leads, a step above muted-soft so the age reads quieter. The age can't go dimmer instead:
                // muted-soft is already near the WCAG AA floor in light themes. Hover brings the row up.
                nested && !active && !needsYou
                  ? 'text-[color-mix(in_oklch,var(--color-muted)_60%,var(--color-muted-soft))] group-hover/row:text-muted-ink'
                  : 'text-muted-ink',
                active && 'text-ink',
                needsYou && 'font-medium text-ink',
              )}
            >
              {thread.title}
            </span>
            {place && (
              <span className="flex min-w-0 items-center gap-1.5 type-caption text-muted-soft/55">
                <span className="flex shrink-0">{place.icon}</span>
                <span className="truncate">{place.label}</span>
              </span>
            )}
          </span>
        </button>
        <span className="flex shrink-0 items-center pr-2">
          {/* On hover the archive action shows; the dot or age stays in view beside it. */}
          <span className="sr-only group-hover/row:not-sr-only group-has-[:focus-visible]/row:not-sr-only">
            <SidebarAction
              onClick={() => void archiveThreads([thread.id])}
              title="Archive"
              aria-label="Archive thread"
            >
              <ArchiveIcon size={12} />
            </SidebarAction>
          </span>
          {/* One slot for the dot and the age, right-aligned, so dots line up with ages and the archive action sits in
              the same place on every row. */}
          <span className="flex min-w-8 justify-end">
            {mark ? (
              <ThreadStatusMark thread={thread} />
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
