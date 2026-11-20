import type {
  Project,
  ThreadSummary,
  Workspace,
} from '@n8n-loop/protocol/host-api/types';
import type {ReactNode} from 'react';
import {useMemo, useState} from 'react';

import {ChevronLeftIcon, PlusIcon} from '@/components/icons';
import {PROJECT_TABS, type ProjectTabId} from '@/features/projects';
import {SETTINGS_TABS, type SettingsTabId} from '@/features/settings';
import {host} from '@/lib/host';
import type {Place} from '@/lib/places';
import {cn} from '@/lib/utils';

import {ProjectSection} from './project-section';
import {RecentThreads} from './recent-threads';
import {
  SidebarAction,
  SidebarFrame,
  SidebarLabel,
  SidebarMeta,
  SidebarNav,
  SidebarRow,
  SidebarRowMain,
  SidebarScroll,
  SidebarSection,
  SidebarTop,
} from './sidebar-parts';
import {useProjectSort} from './use-project-sort';

const NO_THREADS: ThreadSummary[] = [];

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
  memoryNav,
  projectTab,
  projectName,
  onProjectTab,
  onCloseProject,
  contextView,
  changesView,
  usage,
  hubNav,
  onOpenThread,
  onOpenConflicts,
  onOpenTerminal,
  onOpenCloudSettings,
}: {
  /** The Inbox and Automations rows, above Projects. */
  hubNav?: ReactNode;
  workspace: Workspace;
  creatingProject: boolean;
  onNewProject: () => void;
  onEditProject: (project: Project, tab?: ProjectTabId) => void;
  /** Non-null while settings is open; the sidebar then shows settings navigation. */
  settingsTab: SettingsTabId | null;
  onSettingsTab: (tab: SettingsTabId) => void;
  /** Non-null while the Memory page is open; the sidebar then shows its places. */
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
  onOpenConflicts?: (place: Place) => void;
  /** Goes to a place (Local, or a worktree) and brings a terminal tab there to the front. */
  onOpenTerminal?: (place: Place) => void;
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
  const {projectById, threadsByProject, liveThreads} = useMemo(() => {
    const threadsByProject = new Map<string, ThreadSummary[]>();
    const liveThreads: ThreadSummary[] = [];

    for (const t of workspace.threads) {
      if (t.archivedAt) continue;
      liveThreads.push(t);
      const list = threadsByProject.get(t.projectId);
      if (list) list.push(t);
      else threadsByProject.set(t.projectId, [t]);
    }

    return {
      projectById: new Map(workspace.projects.map(p => [p.id, p])),
      threadsByProject,
      liveThreads,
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
                    className="flex h-6 items-center gap-1.5 px-2 type-caption whitespace-nowrap text-[#2f7346] tabular-nums dark:text-[#3c8f55]"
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
                      <span className="dark:text-[#3c8f55]/70">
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
        <SidebarScroll>{memoryNav}</SidebarScroll>
      </SidebarFrame>
    );
  }

  if (settingsTab) {
    return (
      <SidebarFrame>
        <SidebarTop />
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
        {hubNav}
        <RecentThreads
          threads={liveThreads}
          projectById={projectById}
          activeId={workspace.activeThreadId}
          onOpenThread={onOpenThread}
        />
        <div className="mt-4 mb-1 flex items-center justify-between pr-1">
          <SidebarSection className="m-0">Projects</SidebarSection>
          <SidebarAction
            className={cn(creatingProject && 'bg-hairline-soft text-ink')}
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
        {projects.map(project => (
          <ProjectSection
            key={project.id}
            project={project}
            workspace={workspace}
            threads={threadsByProject.get(project.id) ?? NO_THREADS}
            folded={collapsed.has(project.id)}
            onToggle={() => toggle(project.id)}
            sort={sort}
            onEditProject={onEditProject}
            onOpenThread={onOpenThread}
            onOpenConflicts={onOpenConflicts}
            onOpenTerminal={onOpenTerminal}
            onOpenCloudSettings={onOpenCloudSettings}
          />
        ))}
      </SidebarScroll>
      {usage && (
        <div className="shrink-0 border-t border-hairline-soft p-2">
          {usage}
        </div>
      )}
    </SidebarFrame>
  );
}
