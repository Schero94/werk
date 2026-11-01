import type {Project, Workspace} from '@shared/types';
import {ArchiveIcon} from 'lucide-react';
import type {ReactNode} from 'react';
import {useState} from 'react';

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
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  PROJECT_TABS,
  ProjectGlyph,
  type ProjectTabId,
} from '@/features/projects';
import {SETTINGS_TABS, type SettingsTabId} from '@/features/settings';
import {cn} from '@/lib/utils';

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
}: {
  workspace: Workspace;
  creatingProject: boolean;
  onNewProject: () => void;
  onEditProject: (project: Project) => void;
  /** Non-null while settings is open; the sidebar then shows settings navigation. */
  settingsTab: SettingsTabId | null;
  onSettingsTab: (tab: SettingsTabId) => void;
  onCloseSettings: () => void;
  /** Non-null while an existing project is being edited; the sidebar then shows its sections. */
  projectTab: ProjectTabId | null;
  projectName: string;
  onProjectTab: (tab: ProjectTabId) => void;
  onCloseProject: () => void;
  /** Non-null while the context details page is open; the sidebar then lists the thread's user messages. */
  contextView: {
    /** `resumed`: the turn where the model got observations in place of the earlier messages. */
    turns: {text: string; steps: number; resumed?: boolean}[];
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
}) {
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    setCollapsed(next);
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]));
  };
  // Reordering projects: drag a header onto another project, or Alt+Shift+Up/Down on a focused header.
  const [dragging, setDragging] = useState<string | null>(null);
  const [drop, setDrop] = useState<{id: string; after: boolean} | null>(null);
  const move = (id: string, index: number) => {
    if (index < 0 || index >= workspace.projects.length) return;
    void window.rokura.moveProject(id, index);
  };
  const dropOn = (targetId: string, after: boolean) => {
    const ids = workspace.projects.map(p => p.id);
    if (!dragging || dragging === targetId) return;
    const from = ids.indexOf(dragging);
    if (from === -1) return;
    let to = ids.indexOf(targetId) + (after ? 1 : 0);
    if (from < to) to--;
    if (to !== from) move(dragging, to);
  };
  const endDrag = () => {
    setDragging(null);
    setDrop(null);
  };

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
          <div className="flex flex-col gap-0.5">
            {contextView.turns.map((t, i) => (
              <SidebarNav
                // Turns have no ids and never reorder
                key={i}
                active={contextView.selected === i}
                onClick={() => contextView.onSelect(i)}
                aria-current={contextView.selected === i ? 'page' : undefined}
                className="h-auto flex-col items-start gap-0 py-1.5"
              >
                <span className="line-clamp-2 w-full whitespace-normal">
                  {t.text || '(empty message)'}
                </span>
                <span className="flex items-center gap-1.5">
                  <SidebarMeta className="text-left">
                    {t.steps} {t.steps === 1 ? 'step' : 'steps'}
                  </SidebarMeta>
                  {t.resumed && (
                    <span
                      className="inline-flex shrink-0 items-center rounded-(--radius-pill) bg-success-soft px-1.5 py-px type-caption font-medium whitespace-nowrap text-success-ink"
                      title="From here the model got observations in place of the earlier messages"
                    >
                      observations
                    </span>
                  )}
                </span>
              </SidebarNav>
            ))}
          </div>
        </SidebarScroll>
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
        {workspace.projects.map((project, index) => {
          const open = !collapsed.has(project.id);
          const active = workspace.activeProjectId === project.id;
          const threads = workspace.threads.filter(
            t => t.projectId === project.id && !t.archivedAt,
          );
          return (
            <section
              key={project.id}
              className={cn(
                'relative [&+&]:mt-4',
                dragging === project.id && 'opacity-40',
              )}
              onDragOver={e => {
                if (!dragging) return;
                e.preventDefault();
                e.dataTransfer.dropEffect = 'move';
                const r = e.currentTarget.getBoundingClientRect();
                // Above the header's middle drops before; anywhere lower, after.
                const after = e.clientY >= r.top + Math.min(r.height / 2, 16);
                if (drop?.id !== project.id || drop.after !== after)
                  setDrop({id: project.id, after});
              }}
              onDrop={e => {
                e.preventDefault();
                if (drop) dropOn(drop.id, drop.after);
                endDrag();
              }}
            >
              {drop?.id === project.id && dragging !== project.id && (
                <span
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary',
                    drop.after ? '-bottom-2' : '-top-1',
                  )}
                />
              )}
              {/* A header row, with no fill: the chevron darkening on hover says it folds. Dragging it reorders. */}
              <div
                draggable
                onDragStart={e => {
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', project.name);
                  setDragging(project.id);
                }}
                onDragEnd={endDrag}
                onKeyDown={e => {
                  if (!e.altKey || !e.shiftKey) return;
                  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
                    e.preventDefault();
                    move(project.id, index + (e.key === 'ArrowUp' ? -1 : 1));
                  }
                }}
              >
                <SidebarRow header>
                  <SidebarRowMain
                    className="font-medium text-ink"
                    onClick={() => toggle(project.id)}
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
                  <SidebarRowActions header>
                    <ProjectMenu
                      project={project}
                      threadIds={threads.map(t => t.id)}
                      onEdit={() => onEditProject(project)}
                      onNewThread={() => {
                        if (!open) toggle(project.id);
                        void window.rokura.newThread(project.id);
                      }}
                    />
                    <SidebarAction
                      onClick={() => {
                        if (!open) toggle(project.id);
                        void window.rokura.newThread(project.id);
                      }}
                      title="New thread"
                      aria-label="New thread"
                    >
                      <ComposeIcon size={14} />
                    </SidebarAction>
                  </SidebarRowActions>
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
  onEdit,
  onNewThread,
}: {
  project: Project;
  /** The project's threads that aren't archived yet. */
  threadIds: string[];
  onEdit: () => void;
  onNewThread: () => void;
}) {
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
              void window.rokura.archiveThreads(threadIds, true);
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
              void window.rokura.deleteProject(project.id);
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
