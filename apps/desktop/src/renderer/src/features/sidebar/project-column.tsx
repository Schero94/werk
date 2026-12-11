import type {
  Placement,
  Project,
  ThreadSummary,
  Workspace,
} from '@n8n-loop/protocol/host-api/types';
import {ClockIcon, Columns3Icon, LayoutGridIcon} from 'lucide-react';
import {type ReactNode, useMemo, useRef, useState} from 'react';

import {
  ComposeIcon,
  MoreIcon,
  PlusIcon,
  TerminalIcon,
} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {Tooltip, TooltipContent, TooltipTrigger} from '@/components/ui/tooltip';
import {
  useHasDraft,
  useNewThreadDraftKeys,
} from '@/features/composer/kept-drafts';
import {useFeatureFlag} from '@/features/feature-flags';
import {ProjectGlyph, type ProjectTabId} from '@/features/projects';
import {useArchiveOrder} from '@/lib/archive';
import {host} from '@/lib/host';
import {newThreadKey, type Place} from '@/lib/places';
import {useGlide} from '@/lib/use-glide';

import {DraftItem} from './draft-item';
import {useMachineSide, useSwitchable} from './machine-side';
import {MachineSwitch} from './machine-switch';
import {MoreFewer} from './more-fewer';
import {requestNewWorktree} from './new-worktree-request';
import {worktreeFinished} from './place-format';
import {
  cloudFallbackThreads,
  hasProjectCloudGit,
  homePlacement,
  isPlainProject,
  placesSignature,
  sidebarThreads,
} from './project-places';
import {ProjectMenu} from './project-section';
import {ProjectThreadRow} from './project-thread-row';
import {ProjectThreads} from './project-threads';
import {
  SidebarAction,
  SidebarNav,
  SidebarScroll,
  SidebarSection,
  SidebarTop,
} from './sidebar-parts';
import {ThreadListRow} from './thread-list-row';
import {threadPlace} from './thread-place';
import {
  cachedWorktreePrs,
  cachedWorktreeStatus,
  useWorktreeStatus,
} from './use-worktree-status';

/** New thread, beside its list's caption; lit while the new thread view is open. */
function NewThreadAction({
  active,
  onClick,
}: {
  active: boolean;
  onClick: () => void;
}): ReactNode {
  return (
    <SidebarAction
      aria-label="New thread"
      title="New thread"
      aria-pressed={active}
      onClick={onClick}
      className={active ? 'bg-selected text-ink hover:bg-selected' : undefined}
    >
      <ComposeIcon size={14} />
    </SidebarAction>
  );
}

/**
 * What Local threads go by in Home, from the git state last read for the project (Home doesn't ask git for every
 * project): the branch Local had checked out, Local itself when unknown, nothing in a project without git.
 */
function localBranchOf(project: Project): string | null {
  const status = cachedWorktreeStatus(project.id, 'local');
  if (status) return status.git ? (status.branch ?? 'Local') : null;

  return project.worktrees.length || project.cloud ? 'Local' : null;
}

/**
 * Whether a thread's worktree is merged or deleted, from the git and PR state last read for its project (Home doesn't
 * spawn git/gh for every project).
 */
function threadFinishedState(
  thread: ThreadSummary,
  project: Project | undefined,
): 'merged' | 'deleted' | null {
  if (!project || !thread.worktreeId) return null;
  const worktree = project.worktrees.find(w => w.id === thread.worktreeId);
  if (!worktree) return 'deleted';
  const placement = worktree.placement ?? thread.placement ?? 'local';
  const status = cachedWorktreeStatus(project.id, placement);
  const prs = cachedWorktreePrs(project.id, placement);

  return worktreeFinished(
    worktree,
    status?.worktrees[worktree.id],
    prs[worktree.id],
    true,
  );
}

/** What Cloud threads go by in Home: the branch the project's cloud machine had checked out when last read. */
function cloudBranchOf(project: Project): string | null {
  return cachedWorktreeStatus(project.id, 'cloud')?.branch ?? null;
}

/** How many threads a list shows before "Show N more". */
const LIMIT = 12;
/** Recent threads on Home show fifteen at a time. */
const RECENT_PAGE = 15;

const byRecent = (a: ThreadSummary, b: ThreadSummary) =>
  b.updatedAt - a.updatedAt;

/**
 * The project column for one project: its name and menu, then its threads. In a git project they're listed under the
 * place each works in, Local and then its worktrees (+ makes one), with the branch actions places always had
 * (switching and making branches, new worktrees, terminals, merging back); without git, as one list, newest first.
 * The compose button starts a thread where the user is.
 */
export function ProjectColumn({
  project,
  workspace,
  footer,
  onEditProject,
  onOpenThread,
  onOpenConflicts,
  onOpenTerminal,
  onOpenCloudSettings,
}: {
  project: Project;
  workspace: Workspace;
  /** Pinned under the list: the usage card. */
  footer?: ReactNode;
  onEditProject: (project: Project, tab?: ProjectTabId) => void;
  onOpenThread?: () => void;
  onOpenConflicts?: (place: Place) => void;
  onOpenTerminal?: (place: Place) => void;
  onOpenCloudSettings?: () => void;
}): ReactNode {
  const own = useMemo(
    () => sidebarThreads(workspace, project.id).sort(byRecent),
    [workspace, project.id],
  );

  const home = homePlacement(workspace);
  const local = useWorktreeStatus(
    project.id,
    true,
    placesSignature(project, own),
    home,
  );

  const plain = isPlainProject(local[0], project);
  // Archiving the open thread opens the row below it, as the list reads: by place in a git project.
  const [side, setSide] = useMachineSide(project.id);
  const cloudOn = useFeatureFlag('cloud');
  const boardOn = useFeatureFlag('board');
  // While the `cloud` flag is on, a git project's worktrees switch between this computer's and Cloud's.
  const switchable = useSwitchable(project.id);
  // Only checkouts backed by git can create worktrees. When viewing Cloud on a local host, Cloud has its own git clone
  // once ready; on Local (or cloud-only home) the active checkout's status decides.
  const viewingCloud = !plain && cloudOn && switchable && side === 'cloud';
  const canCreateWorktree = viewingCloud
    ? project.cloud?.state === 'ready' && hasProjectCloudGit(project)
    : local[0]?.git === true;

  const order = useMemo(() => {
    if (plain) return own;

    if (home === 'cloud') {
      const cloudReady = project.cloud?.state === 'ready';
      const fallback = cloudFallbackThreads(project, own, cloudReady);

      return cloudReady
        ? [...byPlace(project, own, 'cloud'), ...fallback]
        : own;
    }

    return byPlace(project, own, side);
  }, [plain, home, project, own, side]);

  useArchiveOrder(order);
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? own : own.slice(0, LIMIT);
  const list = useRef<HTMLUListElement>(null);
  useGlide(
    list,
    shown.map(t => t.id),
  );

  // A new thread from the list's own menu starts in the main checkout of the machine the list shows, whichever
  // worktree is open: each worktree has New thread in its own menu.
  const newThread = () => {
    onOpenThread?.();
    void host.newThread(
      project.id,
      undefined,
      !plain && cloudOn && switchable ? side : home,
    );
  };

  // The workspace's Overview or Board is open, with no thread.
  const overviewOpen =
    workspace.activeProjectId === project.id && Boolean(workspace.overview);

  const boardOpen =
    workspace.activeProjectId === project.id && Boolean(workspace.board);

  // The new thread view, open in this project, keeps the New thread button lit.
  const drafting =
    workspace.activeProjectId === project.id &&
    workspace.activeThreadId === null &&
    !workspace.overview &&
    !workspace.board;

  const hasLocalDraft = useHasDraft(newThreadKey(project.id, null, 'local'));

  const allIds = sidebarThreads(workspace, project.id).map(t => t.id);
  const boardAttention = useMemo(
    () =>
      own.filter(
        t => t.board?.status === 'waiting' || t.board?.status === 'sent-back',
      ).length,
    [own],
  );

  return (
    <>
      <SidebarTop
        title={project.name}
        icon={
          <button
            type="button"
            title="Change icon"
            aria-label={`Change ${project.name}'s icon`}
            onClick={() => onEditProject(project)}
            // 24px to hover, but it takes the 16px of a row's icon, so the name lines up with the rows' text.
            className="-mx-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-(--radius-xs) hover:bg-hairline-soft"
          >
            <ProjectGlyph icon={project.icon} size={16} />
          </button>
        }
        actions={
          <ProjectMenu
            project={project}
            threadIds={plain ? allIds : undefined}
            onEdit={() => onEditProject(project)}
            extra={
              plain && (
                <>
                  {onOpenTerminal && (
                    <DropdownMenuItem
                      onClick={() =>
                        onOpenTerminal({
                          projectId: project.id,
                          worktreeId: null,
                        })
                      }
                    >
                      <TerminalIcon size={13} />
                      Open terminal
                    </DropdownMenuItem>
                  )}
                </>
              )
            }
          />
        }
      />
      <SidebarScroll className="pt-0.5">
        {/* The workspace's own page: every thread in it, with none open. */}
        <div className="flex flex-col gap-0.5 pb-1">
          <SidebarNav
            active={overviewOpen}
            aria-current={overviewOpen ? 'page' : undefined}
            onClick={() => {
              onOpenThread?.();
              void host.openOverview(project.id);
            }}
          >
            <LayoutGridIcon size={14} />
            Overview
          </SidebarNav>
          {boardOn && (
            <SidebarNav
              active={boardOpen}
              aria-current={boardOpen ? 'page' : undefined}
              onClick={() => {
                onOpenThread?.();
                void host.openBoard(project.id);
              }}
            >
              <Columns3Icon size={14} />
              <span className="flex-1 truncate">Board</span>
              {boardAttention > 0 && (
                <span className="rounded-full bg-warning-ink/15 px-1.5 py-0.5 text-[10.5px] font-medium text-warning-ink tabular-nums">
                  {boardAttention}
                </span>
              )}
            </SidebarNav>
          )}
        </div>
        <SidebarSection
          // 6px down puts the caption level with the rail's Projects button, as the header is with the logo.
          className={plain ? 'mt-1.5' : 'mt-1.5 mb-2'}
          action={
            <span className="flex items-center gap-1">
              {!plain && cloudOn && switchable && (
                <MachineSwitch value={side} onChange={setSide} threads={own} />
              )}
              {/* The worktrees below register their dialog once they've read git. */}
              <DropdownMenu>
                <DropdownMenuTrigger
                  render={
                    <SidebarAction
                      aria-label="Thread actions"
                      title="Thread actions"
                    />
                  }
                >
                  <MoreIcon size={14} />
                </DropdownMenuTrigger>
                <DropdownMenuContent
                  align="end"
                  sideOffset={6}
                  className="min-w-44"
                >
                  <DropdownMenuItem onClick={newThread}>
                    <ComposeIcon size={13} />
                    New thread
                  </DropdownMenuItem>
                  {canCreateWorktree && (
                    <DropdownMenuItem
                      onClick={() => requestNewWorktree(project.id)}
                    >
                      <PlusIcon size={13} />
                      New worktree…
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </span>
          }
        >
          Threads
        </SidebarSection>
        {!plain ? (
          <ProjectThreads
            project={project}
            workspace={workspace}
            open
            home={local}
            onOpenThread={onOpenThread}
            onOpenConflicts={onOpenConflicts}
            onOpenCloudSettings={onOpenCloudSettings}
          />
        ) : (
          <>
            {/* A new thread being shaped, above the threads already started. */}
            <ul className="flex flex-col gap-px empty:hidden">
              <DraftItem
                project={project}
                place="local"
                active={drafting}
                onOpen={onOpenThread}
              />
            </ul>
            {own.length === 0 && !hasLocalDraft && (
              <p className="mb-1 flex items-center gap-1 px-2 py-1 type-caption text-muted-soft">
                <span>No threads yet ·</span>
                <button
                  type="button"
                  onClick={newThread}
                  className="cursor-pointer rounded-(--radius-xs) text-muted-ink underline-offset-2 transition-colors duration-(--duration-fast) hover:text-ink hover:underline focus-visible:outline-2 focus-visible:outline-focus-ring"
                >
                  New thread
                </button>
              </p>
            )}
          </>
        )}
        {plain && own.length > 0 && (
          <ul ref={list} className="flex flex-col gap-px">
            {shown.map(t => (
              <ProjectThreadRow
                key={t.id}
                project={project}
                thread={t}
                active={t.id === workspace.activeThreadId}
                onOpen={onOpenThread}
              />
            ))}
          </ul>
        )}
        {plain && own.length > LIMIT && (
          <button
            type="button"
            onClick={() => setShowAll(v => !v)}
            className="mt-px w-full cursor-pointer rounded-(--radius-sm) px-2 py-1.5 text-left type-small text-muted-ink hover:bg-floor-hover hover:text-body-strong"
          >
            {showAll ? 'Show fewer' : `Show ${own.length - LIMIT} more`}
          </button>
        )}
      </SidebarScroll>
      {footer}
    </>
  );
}

/**
 * The project's threads in the order its column lists them: by place on the side shown (Local, then worktrees in their
 * sidebar order), newest first in each.
 */
function byPlace(
  project: Project,
  threads: ThreadSummary[],
  side: Placement,
): ThreadSummary[] {
  const places = [
    null,
    ...project.worktrees
      .filter(w => (w.placement ?? 'local') === side)
      .map(w => w.id),
  ];

  return places.flatMap(id =>
    threads.filter(t =>
      id === null
        ? t.worktreeId === null && (t.placement ?? 'local') === side
        : t.worktreeId === id,
    ),
  );
}

/**
 * Home: New thread, then the most recently active threads across every project, each with its project's icon and
 * where it works. Runs of the old automations are listed with the bot that took each over, not here.
 */
export function HomeColumn({
  workspace,
  projectById,
  threads,
  footer,
  onNewThread,
  onOpenThread,
}: {
  workspace: Workspace;
  projectById: ReadonlyMap<string, Project>;
  /** The live (unarchived) threads. */
  threads: ThreadSummary[];
  footer?: ReactNode;
  onNewThread?: () => void;
  onOpenThread?: () => void;
}): ReactNode {
  // Ten recent threads, then ten more at a time.
  const [limit, setLimit] = useState(RECENT_PAGE);

  const recent = useMemo(() => {
    return [...threads].sort(byRecent).filter(t => {
      // An agent review is opened from its thread's Files view, never listed.
      if (t.reviewOf) return false;
      // A bot's own thread is opened from its conversation.
      if (t.privateTo) return false;

      // Runs of the old automations are listed with the bot that took each over.
      return !t.automationId;
    });
  }, [threads]);

  useArchiveOrder(recent);

  // New threads being shaped, across projects: above the recent ones, the last edited first.
  const draftKeys = useNewThreadDraftKeys();
  const openPlace =
    workspace.activeWorktreeId ??
    (workspace.activePlacement === 'cloud' ? 'cloud' : 'local');

  const drafting =
    workspace.activeProjectId !== null &&
    workspace.activeThreadId === null &&
    !workspace.overview &&
    !workspace.board
      ? `${workspace.activeProjectId}:${openPlace}`
      : null;

  const drafts = useMemo(() => {
    const ids = draftKeys.map(k => k.slice('new:'.length));

    return ids.flatMap(id => {
      const at = id.indexOf(':');
      const project = projectById.get(id.slice(0, at));
      const place = id.slice(at + 1);
      // A worktree removed since leaves its page behind; it has nowhere to open.
      if (
        !project ||
        (place !== 'local' &&
          place !== 'cloud' &&
          !project.worktrees.some(w => w.id === place))
      )
        return [];

      return [{id, project, place}];
    });
  }, [draftKeys, projectById]);

  const shown = recent.slice(0, limit);
  const list = useRef<HTMLUListElement>(null);
  useGlide(
    list,
    shown.map(t => t.id),
  );

  return (
    <>
      <SidebarTop
        title="Recent"
        icon={
          <span className="flex size-4 shrink-0 items-center justify-center text-muted-ink">
            <ClockIcon size={15} />
          </span>
        }
      />
      <SidebarScroll className="pt-0.5">
        <SidebarSection
          // Level with the rail's Projects button, as in a project's column.
          className="mt-1.5"
          action={
            onNewThread && (
              // The new thread view keeps the button lit.
              <NewThreadAction
                active={
                  workspace.activeProjectId !== null &&
                  workspace.activeThreadId === null &&
                  !workspace.overview &&
                  !workspace.board
                }
                onClick={onNewThread}
              />
            )
          }
        >
          Threads
        </SidebarSection>
        <ul className="flex flex-col gap-px empty:hidden">
          {drafts.map((d, i) => (
            <DraftItem
              key={d.id}
              project={d.project}
              place={d.place}
              active={d.id === drafting}
              showProject
              localBranch={localBranchOf(d.project)}
              below={drafts[i + 1]}
              onOpen={onOpenThread}
            />
          ))}
        </ul>
        {recent.length === 0 ? (
          drafts.length === 0 && (
            <p className="px-2 py-1 type-small text-muted-ink">
              Your threads will show up here.
            </p>
          )
        ) : (
          <ul ref={list} className="flex flex-col gap-px">
            {shown.map(t => {
              const project = projectById.get(t.projectId);
              const place = threadPlace(
                t,
                project,
                project ? localBranchOf(project) : null,
                project ? cloudBranchOf(project) : null,
              );

              const finished = threadFinishedState(t, project);
              const note =
                finished === 'merged'
                  ? 'Merged'
                  : finished === 'deleted'
                    ? 'Deleted'
                    : null;

              return (
                <ThreadListRow
                  key={t.id}
                  thread={t}
                  active={t.id === workspace.activeThreadId}
                  icon={
                    project && (
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <span
                              className="flex items-center justify-center"
                              aria-label={project.name}
                            />
                          }
                        >
                          <ProjectGlyph icon={project.icon} size={14} />
                        </TooltipTrigger>
                        <TooltipContent side="right" sideOffset={6}>
                          <span>{project.name}</span>
                          {place && (
                            <span className="ml-1.5 font-mono text-[11px] text-muted-soft">
                              {place.label}
                            </span>
                          )}
                        </TooltipContent>
                      </Tooltip>
                    )
                  }
                  title={[t.title, project?.name, place?.label]
                    .filter(Boolean)
                    .join(' · ')}
                  note={note}
                  dimmed={Boolean(finished)}
                  onOpen={onOpenThread}
                />
              );
            })}
          </ul>
        )}
        {/* The chevrons sit in the project icons' column. */}
        <MoreFewer
          more={Math.min(RECENT_PAGE, recent.length - shown.length)}
          fewer={limit > RECENT_PAGE}
          onMore={() => setLimit(limit + RECENT_PAGE)}
          onFewer={() => setLimit(RECENT_PAGE)}
          className="mt-px px-2"
        />
      </SidebarScroll>
      {footer}
    </>
  );
}

/**
 * The open project's worktrees, mounted out of sight while Home shows, so what they offer outside the sidebar (the
 * palette's New worktree, which opens their dialog) keeps working.
 */
export function HiddenPlaces({
  project,
  workspace,
}: {
  project: Project;
  workspace: Workspace;
}): ReactNode {
  const own = useMemo(
    () => sidebarThreads(workspace, project.id),
    [workspace, project.id],
  );

  const home = useWorktreeStatus(
    project.id,
    true,
    placesSignature(project, own),
    homePlacement(workspace),
  );

  if (isPlainProject(home[0], project)) return null;

  return (
    <div hidden>
      <ProjectThreads
        project={project}
        workspace={workspace}
        open
        home={home}
      />
    </div>
  );
}
