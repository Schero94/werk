import type {
  Project,
  ThreadSummary,
  Workspace,
} from '@rokura/protocol/host-api/types';
import {
  ArchiveIcon,
  ChevronsDownUpIcon,
  ChevronsUpDownIcon,
} from 'lucide-react';
import type {ReactNode} from 'react';
import {useMemo, useState} from 'react';

import {
  ChevronLeftIcon,
  ChevronRightIcon,
  ComposeIcon,
  MoreIcon,
  PencilIcon,
  PlusIcon,
  TrashIcon,
} from '@/components/icons';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  PROJECT_TABS,
  ProjectGlyph,
  type ProjectTabId,
} from '@/features/projects';
import {SETTINGS_TABS, type SettingsTabId} from '@/features/settings';
import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

import {
  toggleFoldAll,
  useAllFolded,
  useMachineSide,
  useSwitchable,
} from './machine-side';
import {MachineSwitch} from './machine-switch';
import {ProjectThreads} from './project-threads';
import {
  SidebarAction,
  SidebarFrame,
  SidebarLabel,
  SidebarMeta,
  SidebarNav,
  SidebarRow,
  SidebarRowActions,
  SidebarRowMain,
  SidebarScroll,
  SidebarSection,
  SidebarTop,
} from './sidebar-parts';

const NO_THREADS: ThreadSummary[] = [];
import {useProjectSort} from './use-project-sort';

/**
 * The right end of a project's row: its actions on hover, and for a project with a Cloud, the Local / Cloud switch,
 * which stays put at the edge while the actions appear to its left.
 */
function ProjectRowTail({
  projectId,
  open,
  threads,
  children,
}: {
  projectId: string;
  open: boolean;
  threads: ThreadSummary[];
  children: ReactNode;
}) {
  const [side, setSide] = useMachineSide(projectId);
  const shown = useSwitchable(projectId) && open;

  if (!shown) return <SidebarRowActions header>{children}</SidebarRowActions>;

  return (
    <>
      <SidebarRowActions header className="right-[48px] gap-px">
        {children}
        <span aria-hidden className="mx-1 h-3.5 w-px bg-hairline" />
      </SidebarRowActions>
      <span
        data-machine-switch
        className="absolute inset-y-0 right-1 flex items-center"
      >
        <MachineSwitch value={side} onChange={setSide} threads={threads} />
      </span>
    </>
  );
}

const moveProject = (id: string, index: number) =>
  void host.moveProject(id, index);

const COLLAPSED_KEY = 'rokura.collapsedProjects';

function loadCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]'));
  } catch {
    return new Set();
  }
}

export function Sidebar({
  workspace,
  creatingProject,
  onNewProject,
  onEditProject,
  settingsTab,
  onSettingsTab,
  onCloseSettings,
  memoryNav,
  projectTab,
  projectName,
  onProjectTab,
  onCloseProject,
  contextView,
  changesView,
  usage,
  onOpenThread,
  onOpenConflicts,
  onOpenTerminal,
  onOpenCloudSettings,
}: {
  workspace: Workspace;
  creatingProject: boolean;
  onNewProject: () => void;
  onEditProject: (project: Project) => void;
  /** Non-null while settings is open; the sidebar then shows settings navigation. */
  settingsTab: SettingsTabId | null;
  onSettingsTab: (tab: SettingsTabId) => void;
  onCloseSettings: () => void;
  /** Non-null while the Memory page is open; the sidebar then shows its places. Back closes it like settings. */
  memoryNav?: ReactNode;
  /** Non-null while an existing project is being edited; the sidebar then shows its sections. */
  projectTab: ProjectTabId | null;
  projectName: string;
  onProjectTab: (tab: ProjectTabId) => void;
  onCloseProject: () => void;
  /** Non-null while the context details page is open; the sidebar then lists the thread's user messages. */
  contextView: {
    /**
     * `observations`: set on a turn where the model got a fresh observation log in place of the earlier messages.
     * `window`: how full the context window was at the turn's last call, already formatted (e.g. "45K").
     */
    turns: {
      text: string;
      window: string | null;
      observations?: {
        tokens: string | null;
        first: boolean;
        midTurn: boolean;
      } | null;
    }[];
    selected: number;
    onSelect: (index: number) => void;
    onClose: () => void;
  } | null;
  /** Non-null while the code review is open; the sidebar then shows the changed files. */
  changesView: {files: ReactNode; onClose: () => void} | null;
  /** The spend-at-a-glance card, pinned to the bottom below the projects. */
  usage?: ReactNode;
  /** A thread was clicked, even the one already open, e.g. to leave a page shown over it. */
  onOpenThread?: () => void;
  /** Opens the page to resolve a checkout's conflicts by hand. */
  onOpenConflicts?: (place: {
    projectId: string;
    worktreeId: string | null;
  }) => void;
  /** Goes to a place (Local, or a worktree) and brings a terminal tab there to the front. */
  onOpenTerminal?: (place: {
    projectId: string;
    worktreeId: string | null;
  }) => void;
  /** Opens Settings → Cloud, from a project's Cloud place. */
  onOpenCloudSettings?: () => void;
}) {
  const [collapsed, setCollapsed] = useState(loadCollapsed);

  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    setCollapsed(next);
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
  };

  // Reordering projects: drag a header, or Alt+Shift+Up/Down on a focused header.
  const sort = useProjectSort(
    workspace.projects.map(p => p.id),
    moveProject,
  );

  // Projects by id and each project's live threads, worked out once per workspace rather than per project per render.
  const {projectById, threadsByProject} = useMemo(() => {
    const threadsByProject = new Map<string, ThreadSummary[]>();

    for (const t of workspace.threads) {
      if (t.archivedAt) continue;
      const list = threadsByProject.get(t.projectId);
      if (list) list.push(t);
      else threadsByProject.set(t.projectId, [t]);
    }

    return {
      projectById: new Map(workspace.projects.map(p => [p.id, p])),
      threadsByProject,
    };
  }, [workspace.projects, workspace.threads]);

  const projects = sort.order
    .map(id => projectById.get(id))
    .filter(p => p !== undefined);

  if (changesView) {
    return (
      <SidebarFrame>
        <SidebarTop />
        <div className="shrink-0 px-2 pb-2">
          <SidebarNav onClick={changesView.onClose}>
            <ChevronLeftIcon size={14} />
            Back to chat
          </SidebarNav>
        </div>
        <SidebarScroll>{changesView.files}</SidebarScroll>
      </SidebarFrame>
    );
  }

  if (contextView) {
    return (
      <SidebarFrame>
        <SidebarTop />
        <div className="shrink-0 px-2 pb-2">
          <SidebarNav onClick={contextView.onClose}>
            <ChevronLeftIcon size={14} />
            Back to chat
          </SidebarNav>
        </div>
        <SidebarScroll>
          <SidebarSection>Messages</SidebarSection>
          {/* A rail down the left: a dot per message, a hollow green node where an observation log took over. */}
          <div className="relative flex flex-col gap-px">
            <span
              aria-hidden
              className="pointer-events-none absolute top-3.5 bottom-3.5 left-3.5 w-px -translate-x-1/2 bg-hairline/70"
            />
            {contextView.turns.map((t, i) => (
              // Turns have no ids and never reorder
              <div key={i}>
                {t.observations && (
                  <div
                    className="flex h-6 items-center gap-1.5 px-2 type-caption whitespace-nowrap text-[#3c8f55] tabular-nums"
                    title={
                      (t.observations.first
                        ? 'From here the model got observations in place of the earlier messages'
                        : 'The observation log was brought up to date and swapped in for the messages since the last one') +
                      (t.observations.midTurn
                        ? '. It happened partway through this message, after some calls had run on the full history.'
                        : '.')
                    }
                  >
                    <span className="relative flex w-3 shrink-0 justify-center">
                      <i className="size-1.5 rounded-full border border-[#3c8f55]/80 bg-surface-soft" />
                    </span>
                    <span className="min-w-0 flex-1 truncate">
                      {t.observations.first ? 'Memory' : 'Memory saved'}
                    </span>
                    {t.observations.tokens && (
                      <span className="text-[#3c8f55]/70">
                        {t.observations.tokens}
                      </span>
                    )}
                  </div>
                )}
                <SidebarRow active={contextView.selected === i}>
                  <SidebarRowMain
                    onClick={() => contextView.onSelect(i)}
                    aria-current={
                      contextView.selected === i ? 'page' : undefined
                    }
                    title={
                      t.window ? `${t.text}\n${t.window} in the window` : t.text
                    }
                  >
                    <span className="relative flex w-3 shrink-0 justify-center">
                      <i className="size-1.5 rounded-full bg-muted-soft/60" />
                    </span>
                    <SidebarLabel>{t.text || '(empty message)'}</SidebarLabel>
                    <SidebarMeta>{t.window ?? '—'}</SidebarMeta>
                  </SidebarRowMain>
                </SidebarRow>
              </div>
            ))}
          </div>
        </SidebarScroll>
      </SidebarFrame>
    );
  }

  if (memoryNav) {
    return (
      <SidebarFrame>
        <SidebarTop />
        <div className="shrink-0 px-2 pb-2">
          <SidebarNav onClick={onCloseSettings}>
            <ChevronLeftIcon size={14} />
            Back
          </SidebarNav>
        </div>
        <SidebarScroll>{memoryNav}</SidebarScroll>
      </SidebarFrame>
    );
  }

  if (settingsTab) {
    return (
      <SidebarFrame>
        <SidebarTop />
        <div className="shrink-0 px-2 pb-2">
          <SidebarNav onClick={onCloseSettings}>
            <ChevronLeftIcon size={14} />
            Back
          </SidebarNav>
        </div>
        <SidebarScroll>
          <SidebarSection>Settings</SidebarSection>
          <div className="flex flex-col gap-0.5">
            {SETTINGS_TABS.map(t => (
              <SidebarNav
                key={t.id}
                active={settingsTab === t.id}
                onClick={() => onSettingsTab(t.id)}
                aria-current={settingsTab === t.id ? 'page' : undefined}
              >
                <t.icon size={14} />
                {t.label}
              </SidebarNav>
            ))}
          </div>
        </SidebarScroll>
      </SidebarFrame>
    );
  }

  if (projectTab) {
    return (
      <SidebarFrame>
        <SidebarTop />
        <div className="shrink-0 px-2 pb-2">
          <SidebarNav onClick={onCloseProject}>
            <ChevronLeftIcon size={14} />
            Back
          </SidebarNav>
        </div>
        <SidebarScroll>
          <SidebarSection className="truncate">{projectName}</SidebarSection>
          <div className="flex flex-col gap-0.5">
            {PROJECT_TABS.map(t => (
              <SidebarNav
                key={t.id}
                active={projectTab === t.id}
                onClick={() => onProjectTab(t.id)}
                aria-current={projectTab === t.id ? 'page' : undefined}
              >
                <t.icon size={14} />
                {t.label}
              </SidebarNav>
            ))}
          </div>
        </SidebarScroll>
      </SidebarFrame>
    );
  }

  return (
    <SidebarFrame>
      <SidebarTop />
      <SidebarScroll>
        <div className="group/projects mt-3 mb-1 flex items-center justify-between pr-1">
          <SidebarSection className="m-0">Projects</SidebarSection>
          <SidebarAction
            className={cn(
              'opacity-0 transition-opacity duration-(--duration-fast) group-hover/projects:opacity-100 focus-visible:opacity-100',
              creatingProject && 'bg-hairline-soft text-ink opacity-100',
            )}
            onClick={onNewProject}
            title="New project"
            aria-label="New project"
          >
            <PlusIcon size={14} />
          </SidebarAction>
        </div>
        {workspace.projects.length === 0 && (
          <p className="px-2 py-1 type-small text-muted-ink">
            Your projects will show up here.
          </p>
        )}
        {projects.map(project => {
          // A dragged project folds to its header, like Linear's, so the gap it opens is easy to aim for.
          const open =
            !collapsed.has(project.id) && sort.dragging !== project.id;

          const active = workspace.activeProjectId === project.id;
          const threads = threadsByProject.get(project.id) ?? NO_THREADS;

          return (
            <section
              key={project.id}
              ref={sort.ref(project.id)}
              style={sort.styleFor(project.id)}
              className={cn(
                'relative rounded-(--radius-sm) transition-[background-color,box-shadow] duration-(--duration-fast) [&+&]:mt-4',
                sort.dragging === project.id &&
                  'bg-surface shadow-lg ring-1 ring-hairline-soft',
                sort.dragging && '[&_*]:pointer-events-none',
              )}
            >
              {/* A header row, with no fill: the chevron darkening on hover says it folds. Pressing and moving it
                  reorders the projects. */}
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
                <SidebarRow
                  header
                  className="[&:has([data-machine-switch])>button]:pr-[52px]"
                >
                  <SidebarRowMain
                    className="font-medium text-ink"
                    // ⌥-click folds or unfolds the project's places, keeping the project open.
                    onClick={e => {
                      if (e.altKey && open) toggleFoldAll(project.id);
                      else toggle(project.id);
                    }}
                    aria-expanded={open}
                  >
                    <ChevronRightIcon
                      size={11}
                      className={cn(
                        'shrink-0 text-muted-ink transition-[rotate,color] duration-(--duration-fast) ease-(--ease-out) group-hover/row:text-ink',
                        open && 'rotate-90',
                      )}
                    />
                    <ProjectGlyph
                      icon={project.icon}
                      size={14}
                      className={active ? 'text-ink' : 'text-muted-ink'}
                    />
                    <SidebarLabel>{project.name}</SidebarLabel>
                    {project.sources.length > 1 && (
                      <SidebarMeta title={`${project.sources.length} sources`}>
                        {project.sources.length}
                      </SidebarMeta>
                    )}
                  </SidebarRowMain>
                  {/* A project row's icons stay muted, even on a hovered action. */}
                  <ProjectRowTail
                    projectId={project.id}
                    open={open}
                    threads={threads}
                  >
                    <ProjectMenu
                      project={project}
                      threadIds={threads.map(t => t.id)}
                      open={open}
                      onEdit={() => onEditProject(project)}
                      onNewThread={() => {
                        if (!open) toggle(project.id);
                        void host.newThread(project.id);
                      }}
                    />
                    <SidebarAction
                      onClick={() => {
                        if (!open) toggle(project.id);
                        void host.newThread(project.id);
                      }}
                      title="New thread"
                      aria-label="New thread"
                    >
                      <ComposeIcon size={14} />
                    </SidebarAction>
                  </ProjectRowTail>
                </SidebarRow>
              </div>
              <div className="relative pl-[18px]">
                <ProjectThreads
                  project={project}
                  workspace={workspace}
                  open={open}
                  onEditProject={onEditProject}
                  onOpenThread={onOpenThread}
                  onOpenConflicts={onOpenConflicts}
                  onOpenTerminal={onOpenTerminal}
                  onOpenCloudSettings={onOpenCloudSettings}
                />
                {/* A guide under the project's chevron, down past its last thread, so a long project reads as one
                    section. The branch icons sit under the project's icon, so it runs to their left, and the rows
                    start to its right so a selected or hovered row doesn't cross it. */}
                {open && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute top-0.5 bottom-0.5 left-[13px] w-px bg-hairline-soft"
                  />
                )}
              </div>
            </section>
          );
        })}
      </SidebarScroll>
      {usage && <div className="shrink-0 p-2">{usage}</div>}
    </SidebarFrame>
  );
}

/** The project row's menu: everything you can do with it, including opening the edit page. */
function ProjectMenu({
  project,
  threadIds,
  open,
  onEdit,
  onNewThread,
}: {
  project: Project;
  /** The project's threads that aren't archived yet. */
  threadIds: string[];
  open: boolean;
  onEdit: () => void;
  onNewThread: () => void;
}) {
  const allFolded = useAllFolded(project.id);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <SidebarAction
            title="Project actions"
            aria-label={`Actions for ${project.name}`}
          />
        }
      >
        <MoreIcon size={14} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" sideOffset={6} className="min-w-48">
        <DropdownMenuItem onClick={onNewThread}>
          <ComposeIcon size={13} />
          New thread
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onEdit}>
          <PencilIcon size={13} />
          Edit project
        </DropdownMenuItem>
        {open && allFolded !== null && (
          <DropdownMenuItem onClick={() => toggleFoldAll(project.id)}>
            {allFolded ? (
              <ChevronsUpDownIcon size={13} />
            ) : (
              <ChevronsDownUpIcon size={13} />
            )}
            {allFolded ? 'Expand all' : 'Collapse all'}
            <DropdownMenuShortcut>⌥ Click</DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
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
              void host.archiveThreads(threadIds, true);
            }
          }}
        >
          <ArchiveIcon size={13} />
          Archive all threads
        </DropdownMenuItem>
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
          Delete project
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
