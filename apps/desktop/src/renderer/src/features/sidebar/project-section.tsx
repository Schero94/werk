import type {
  Project,
  ThreadSummary,
  Workspace,
} from '@n8n-loop/protocol/host-api/types';
import {ArchiveIcon, LayoutGridIcon} from 'lucide-react';
import {type ReactNode, useMemo} from 'react';

import {
  ChevronRightIcon,
  ComposeIcon,
  MoreIcon,
  SettingsIcon,
  TerminalIcon,
  TrashIcon,
} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {ProjectGlyph, type ProjectTabId} from '@/features/projects';
import {archiveThreads} from '@/lib/archive';
import {host} from '@/lib/host';
import {type Place, returnToPlace} from '@/lib/places';
import {cn} from '@/lib/utils';

import {
  homePlacement,
  isPlainProject,
  placesSignature,
  sidebarThreads,
} from './project-places';
import {ProjectThreads} from './project-threads';
import {
  SidebarAction,
  SidebarLabel,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
} from './sidebar-parts';
import {neediest, sideNeed} from './thread-needs';
import type {useProjectSort} from './use-project-sort';
import {useWorktreeStatus} from './use-worktree-status';

/**
 * A project in the sidebar. A git project is a header that folds, with its places under it. A project without git is
 * a single row that stands for its folders: a click goes back to it as it was left, or starts a thread in it when it's
 * already open.
 */
export function ProjectSection({
  project,
  workspace,
  threads,
  folded,
  onToggle,
  sort,
  onEditProject,
  onOpenThread,
  onOpenConflicts,
  onOpenTerminal,
  onOpenCloudSettings,
}: {
  project: Project;
  workspace: Workspace;
  /** The project's threads that aren't archived, automation runs included: what "Archive all threads" archives. */
  threads: ThreadSummary[];
  /** The user folded it. Only a git project folds. */
  folded: boolean;
  onToggle: () => void;
  sort: ReturnType<typeof useProjectSort>;
  onEditProject: (project: Project, tab?: ProjectTabId) => void;
  onOpenThread?: () => void;
  onOpenConflicts?: (place: Place) => void;
  onOpenTerminal?: (place: Place) => void;
  onOpenCloudSettings?: () => void;
}): ReactNode {
  const own = useMemo(
    () => sidebarThreads(workspace, project.id),
    [workspace, project.id],
  );

  // A dragged project folds to its header, like Linear's, so the gap it opens is easy to aim for.
  const dragging = sort.dragging === project.id;

  // Read here rather than in its places, so the row knows whether the project has git. A project still without git
  // keeps being read even folded, so it turns into a git project's header once it gets a repository.
  const local = useWorktreeStatus(
    project.id,
    status => !folded || isPlainProject(status, project),
    placesSignature(project, own),
    homePlacement(workspace),
  );

  const plain = isPlainProject(local[0], project);
  const open = !plain && !folded && !dragging;
  const active = workspace.activeProjectId === project.id;

  const newThread = () => void host.newThread(project.id);

  const menu = (
    <ProjectMenu
      project={project}
      threadIds={plain ? threads.map(t => t.id) : undefined}
      onEdit={() => onEditProject(project)}
      onNewThread={plain ? newThread : undefined}
      extra={
        plain && (
          <>
            {onOpenTerminal && (
              <DropdownMenuItem
                onClick={() =>
                  onOpenTerminal({projectId: project.id, worktreeId: null})
                }
              >
                <TerminalIcon size={13} />
                Open terminal
              </DropdownMenuItem>
            )}
            <DropdownMenuItem
              onClick={() => {
                onOpenThread?.();
                void host.openOverview(project.id);
              }}
            >
              <LayoutGridIcon size={13} />
              Overview
            </DropdownMenuItem>
          </>
        )
      }
    />
  );

  return (
    <section
      ref={sort.ref(project.id)}
      style={sort.styleFor(project.id)}
      className={cn(
        // Projects sit close like a list, an unfolded one's places right under it.
        // A column, so its rows' bottom margins stay inside it rather than merging with the gap to the next project.
        'relative flex flex-col rounded-(--radius-sm) transition-[background-color,box-shadow] duration-(--duration-fast) [&+&]:mt-0.5',
        dragging && 'bg-surface shadow-lg ring-1 ring-hairline-soft',
        sort.dragging && '[&_*]:pointer-events-none',
      )}
    >
      {/* Pressing and moving the row reorders the projects; so does Alt+Shift+Up/Down on it. */}
      <div
        onPointerDown={e => sort.onPointerDown(project.id, e)}
        onKeyDown={e => {
          if (!e.altKey || !e.shiftKey) return;

          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            sort.moveBy(project.id, e.key === 'ArrowUp' ? -1 : 1);
          }
        }}
      >
        {plain ? (
          <PlainProjectRow
            project={project}
            workspace={workspace}
            threads={own}
            onNewThread={newThread}
            onOpenThread={onOpenThread}
          >
            {menu}
          </PlainProjectRow>
        ) : (
          // A header row, with no fill: the chevron darkening on hover says it folds.
          <SidebarRow
            header
            className="[&:has([data-machine-switch])>button]:pr-[52px]"
          >
            <SidebarRowMain
              className="font-medium text-ink"
              onClick={onToggle}
              aria-expanded={open}
            >
              {/* The icon turns into the fold chevron on hover or focus, in the same column as every row's icon. */}
              <span className="relative flex w-4 shrink-0 justify-center">
                <span className="flex transition-opacity duration-(--duration-fast) group-hover/row:opacity-0 group-has-[:focus-visible]/row:opacity-0">
                  <ProjectGlyph
                    icon={project.icon}
                    size={14}
                    className={active ? 'text-ink' : 'text-muted-ink'}
                  />
                </span>
                <ChevronRightIcon
                  size={12}
                  className={cn(
                    'absolute inset-0 m-auto text-ink opacity-0 transition-[rotate,opacity] duration-(--duration-fast) ease-(--ease-out) group-hover/row:opacity-100 group-has-[:focus-visible]/row:opacity-100',
                    open && 'rotate-90',
                  )}
                />
              </span>
              <SidebarLabel>{project.name}</SidebarLabel>
              {/* Folded, the project still says what its threads need; unfolded, its places do. */}
              {!open && <NeedDot threads={own} onOpenThread={onOpenThread} />}
            </SidebarRowMain>
            {/* A project row's icons stay muted, even on a hovered action. */}
            <SidebarRowActions header>{menu}</SidebarRowActions>
          </SidebarRow>
        )}
      </div>
      {/* Places indent so their icon sits under the project's name. */}
      <div className="pl-5">
        <ProjectThreads
          project={project}
          workspace={workspace}
          open={open}
          home={local}
          onOpenThread={onOpenThread}
          onOpenConflicts={onOpenConflicts}
          onOpenCloudSettings={onOpenCloudSettings}
        />
      </div>
    </section>
  );
}

/**
 * A project without git, as one row: filled while its thread (or its new thread view) is open, with the dot of the
 * most urgent thing its threads need. A click goes back to it as it was left; on the open one it starts a new thread.
 */
function PlainProjectRow({
  project,
  workspace,
  threads,
  onNewThread,
  onOpenThread,
  children,
}: {
  project: Project;
  workspace: Workspace;
  threads: ThreadSummary[];
  onNewThread: () => void;
  onOpenThread?: () => void;
  /** The project's menu, among the row's actions. */
  children: ReactNode;
}) {
  const activeThread = workspace.threads.find(
    t => t.id === workspace.activeThreadId,
  );

  const here =
    workspace.activeProjectId === project.id &&
    (activeThread
      ? !activeThread.worktreeId && activeThread.placement !== 'cloud'
      : workspace.activeThreadId === null &&
        !workspace.overview &&
        !workspace.board);

  const go = () => {
    if (here) return onNewThread();
    onOpenThread?.();
    void returnToPlace(threads, {
      projectId: project.id,
      worktreeId: null,
      placement: 'local',
    });
  };

  return (
    <SidebarRow active={here} className="mb-px">
      {/* The name is the row's button; the dot beside it is a button of its own, so they sit side by side rather
          than one inside the other. A click anywhere else on the row does what the name does. */}
      <div
        role="presentation"
        className="flex h-full min-w-0 flex-1 cursor-pointer items-center gap-2 px-2 type-small font-medium text-ink"
        onClick={e => {
          // The dot is a control of its own; anything else on the row does what the name does.
          if (e.detail > 1 || (e.target as Element).closest('[data-need]'))
            return;
          go();
        }}
      >
        <span className="flex w-4 shrink-0 justify-center">
          <ProjectGlyph
            icon={project.icon}
            size={14}
            className={cn('shrink-0', here ? 'text-ink' : 'text-muted-ink')}
          />
        </span>
        {/* A button so the keyboard reaches the row's click too; the click itself is the row's. */}
        <button
          type="button"
          className="min-w-0 shrink cursor-pointer truncate text-left"
          title={
            here ? `New thread in ${project.name}` : `Go to ${project.name}`
          }
        >
          {project.name}
        </button>
        <span className="flex-1" />
        <NeedDot threads={threads} onOpenThread={onOpenThread} />
      </div>
      <SidebarRowActions>
        {children}
        <NewThreadAction onClick={onNewThread} />
      </SidebarRowActions>
    </SidebarRow>
  );
}

/** The dot of the most urgent thing a project's threads need; a click opens that thread. */
function NeedDot({
  threads,
  onOpenThread,
}: {
  threads: ThreadSummary[];
  onOpenThread?: () => void;
}) {
  const need = sideNeed(threads);
  const needy = neediest(threads);
  if (!need || !needy) return null;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            role="button"
            tabIndex={-1}
            data-need
            className="relative z-10 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full hover:bg-hairline-soft"
            aria-label={`Open ${needy.title}, ${need.text}`}
            onClick={e => {
              // Inside the fold button of a git project's row: open the thread, don't fold.
              e.stopPropagation();
              onOpenThread?.();
              void host.openThread(needy.id);
            }}
            // Out of the tab order (a button can't sit in the row's button); the keyboard opens it from the thread menu.
            onKeyDown={e => e.stopPropagation()}
          />
        }
      >
        <span className={need.dot} />
      </TooltipTrigger>
      <TooltipContent
        side="right"
        className="flex-col items-start gap-0.5 py-1.5"
      >
        <span className="truncate font-medium text-ink">{needy.title}</span>
        <span className={cn('text-[11px] leading-3.5', need.tone)}>
          {need.label}
        </span>
      </TooltipContent>
    </Tooltip>
  );
}

function NewThreadAction({onClick}: {onClick: () => void}) {
  return (
    <SidebarAction onClick={onClick} title="New thread" aria-label="New thread">
      <ComposeIcon size={14} />
    </SidebarAction>
  );
}

/** The project row's menu: everything you can do with it, including opening the edit page. */
export function ProjectMenu({
  project,
  threadIds,
  onEdit,
  onNewThread,
  extra,
}: {
  project: Project;
  /** The project's threads that aren't archived yet; omitted for git projects, whose threads live under their places. */
  threadIds?: string[];
  onEdit: () => void;
  /** Starts a new thread in a plain project; git projects start threads from their branch or worktree rows. */
  onNewThread?: () => void;
  /** Items after New thread: a project without git has the ones its folder row had. */
  extra?: ReactNode;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <SidebarAction
            title="Workspace actions"
            aria-label={`Actions for ${project.name}`}
          />
        }
      >
        <MoreIcon size={14} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="min-w-48">
        {onNewThread && (
          <DropdownMenuItem onClick={onNewThread}>
            <ComposeIcon size={13} />
            New thread
          </DropdownMenuItem>
        )}
        {extra}
        <DropdownMenuItem onClick={onEdit}>
          <SettingsIcon size={13} />
          Workspace settings
        </DropdownMenuItem>
        {threadIds && (
          <DropdownMenuItem
            disabled={threadIds.length === 0}
            onClick={() => {
              const n = threadIds.length;
              const what = n === 1 ? 'its thread' : `all ${n} threads`;

              if (
                confirm(
                  `Archive ${what} in "${project.name}"? Running threads are stopped.`,
                )
              ) {
                void archiveThreads(threadIds);
              }
            }}
          >
            <ArchiveIcon size={13} />
            Archive all threads
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onClick={() => {
            if (
              confirm(
                `Delete "${project.name}" and all of its threads? Nothing on disk is touched.`,
              )
            ) {
              void host.deleteProject(project.id);
            }
          }}
        >
          <TrashIcon size={13} />
          Delete workspace
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
