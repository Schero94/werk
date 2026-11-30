import type {Bot, BotsView} from '@n8n-loop/protocol/host-api/bots';
import type {
  Project,
  ThreadSummary,
  Workspace,
} from '@n8n-loop/protocol/host-api/types';
import {
  AlertTriangleIcon,
  BotIcon,
  BrainIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  CloudIcon,
  DollarSignIcon,
  EllipsisIcon,
  FolderIcon,
  GitBranchIcon,
  InboxIcon,
  LaptopIcon,
  PanelRightIcon,
  PlusIcon,
  SearchIcon,
  Settings2Icon,
  SettingsIcon,
} from 'lucide-react';
import {type ReactNode, useEffect, useMemo, useState} from 'react';

import type {PanelTab} from '@/app/panel-state';
import {ComposeIcon} from '@/components/icons';
import {BotFace} from '@/features/bots/bot-face';
import {moodOf} from '@/features/bots/bot-palette';
import {
  PROJECT_TABS,
  ProjectGlyph,
  type ProjectTabId,
} from '@/features/projects';
import {type SettingsTabId, useSettingsTabs} from '@/features/settings';
import {ProjectColumn} from '@/features/sidebar/project-column';
import {homePlacement} from '@/features/sidebar/project-places';
import {hasMark, NEED_DOT, sideNeed} from '@/features/sidebar/thread-needs';
import {cachedWorktreeStatus} from '@/features/sidebar/use-worktree-status';
import {host, NEW_THREAD_EVENT, OPEN_THREAD_EVENT} from '@/lib/host';
import type {Place} from '@/lib/places';
import {relativeTime} from '@/lib/relative-time';
import {cn} from '@/lib/utils';

import {MobileGitSheet} from './mobile-git-sheet';
import {MobileSheet} from './mobile-sheet';

export type MobileTab = 'inbox' | 'workspaces' | 'bots' | 'more';
type MobileScreen = 'root' | 'project' | 'content';

const RECENT_PAGE = 15;

const STATUS_LABEL: Record<string, string> = {
  waiting: 'Needs input',
  running: 'Running',
  interrupted: 'Interrupted',
  unread: 'Finished',
};

function threadStateKey(
  t: ThreadSummary,
): 'waiting' | 'running' | 'interrupted' | 'unread' | null {
  if (t.status === 'waiting') return 'waiting';
  if (t.status === 'running') return 'running';
  if (t.interrupted) return 'interrupted';
  if (t.unread) return 'unread';

  return null;
}

const PANEL_TAB_LABELS: Record<PanelTab, string> = {
  files: 'Files',
  changes: 'Changes',
  agents: 'Agents',
  ports: 'Ports',
};

export function MobileShell({
  workspace,
  listedWorkspace,
  threadsByProject,
  project,
  thread,
  place,
  placeLabel,
  botsView,
  botThreads,
  openBotOf,
  memoryPendingCount,
  usageTotalLabel,
  // Active cover / page state
  showSettings,
  settingsTab,
  onSettingsTab,
  showingMemory,
  memoryLabel,
  memoryNav,
  showingUsage,
  editingProject,
  projectTab,
  onProjectTab,
  hubTitle,
  showingChanges,
  showingConflicts,
  showingContext,
  // Navigation & actions
  onNewThread,
  onOpenThread,
  readOnly = false,
  onNewProject,
  onEditProject,
  onOpenBot,
  onNewBot,
  onBotSettings,
  onOpenMemory,
  onOpenSettings,
  onOpenUsage,
  onOpenPalette,
  onLeaveCovers,
  onOpenConflicts,
  onOpenTerminal,
  onReviewAll,
  onOpenContext,
  // Git & panel state
  changesCount,
  conflictsCount,
  panelAllowed,
  shownPanelTabs,
  activePanelTab,
  onPanelTab,
  panels,
  sourceControl,
  botPanelAllowed,
  botPanelHeader,
  botPanelBody,
  // Main content slots
  mainContent,
}: {
  workspace: Workspace;
  listedWorkspace: Workspace;
  threadsByProject: Map<string, ThreadSummary[]>;
  project: Project | undefined;
  thread: ThreadSummary | undefined;
  place: Place | null;
  placeLabel: string | null;
  botsView: BotsView | null;
  botThreads: ThreadSummary[];
  openBotOf: Bot | undefined;
  memoryPendingCount: number;
  usageTotalLabel: string | null;
  showSettings: boolean;
  settingsTab: SettingsTabId;
  onSettingsTab: (tab: SettingsTabId) => void;
  showingMemory: boolean;
  memoryLabel: string;
  memoryNav: ReactNode;
  showingUsage: boolean;
  editingProject: Project | null | undefined;
  projectTab: ProjectTabId;
  onProjectTab: (tab: ProjectTabId) => void;
  hubTitle: string | null;
  showingChanges: boolean;
  showingConflicts: boolean;
  showingContext: boolean;
  onNewThread: (projectId?: string) => void;
  onOpenThread: () => void;
  readOnly?: boolean;
  onNewProject: () => void;
  onEditProject: (project: Project, tab?: ProjectTabId) => void;
  onOpenBot: (bot: Bot) => void;
  onNewBot: () => void;
  onBotSettings: (bot: Bot) => void;
  onOpenMemory: () => void;
  onOpenSettings: (tab?: SettingsTabId) => void;
  onOpenUsage: () => void;
  onOpenPalette: () => void;
  onLeaveCovers: () => void;
  onOpenConflicts: (place: Place) => void;
  onOpenTerminal: (place: Place) => void;
  onReviewAll: () => void;
  onOpenContext: () => void;
  changesCount: number;
  conflictsCount: number;
  panelAllowed: boolean;
  shownPanelTabs: readonly PanelTab[];
  activePanelTab: PanelTab;
  onPanelTab: (tab: PanelTab) => void;
  panels: Record<PanelTab, ReactNode>;
  sourceControl: ReactNode;
  botPanelAllowed: boolean;
  botPanelHeader: ReactNode;
  botPanelBody: ReactNode;
  mainContent: ReactNode;
}) {
  const [tab, setTab] = useState<MobileTab>('inbox');
  const [screen, setScreen] = useState<MobileScreen>('root');
  const [origin, setOrigin] = useState<'cloud' | 'local'>('cloud');
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(
    null,
  );

  const [returnToProject, setReturnToProject] = useState(false);
  const [recentLimit, setRecentLimit] = useState(RECENT_PAGE);
  const [gitSheetOpen, setGitSheetOpen] = useState(false);
  const [toolsSheetOpen, setToolsSheetOpen] = useState(false);
  const [botSheetOpen, setBotSheetOpen] = useState(false);
  const [memoryNavOpen, setMemoryNavOpen] = useState(false);

  const settingsTabs = useSettingsTabs();

  const hasCover =
    showSettings ||
    showingMemory ||
    showingUsage ||
    editingProject !== undefined ||
    Boolean(hubTitle) ||
    showingChanges ||
    showingConflicts ||
    showingContext;

  // If a cover opens (e.g. from CommandPalette or a link inside a card), push to content automatically.
  useEffect(() => {
    if (hasCover) setScreen('content');
  }, [hasCover]);

  // Any host.newThread or host.openThread (from ProjectColumn, PlaceTree, CommandPalette, or a card) pushes to content.
  useEffect(() => {
    const enterContent = () => {
      setScreen(prev => {
        if (prev === 'project') setReturnToProject(true);
        return 'content';
      });
    };

    window.addEventListener(NEW_THREAD_EVENT, enterContent);
    window.addEventListener(OPEN_THREAD_EVENT, enterContent);

    return () => {
      window.removeEventListener(NEW_THREAD_EVENT, enterContent);
      window.removeEventListener(OPEN_THREAD_EVENT, enterContent);
    };
  }, []);

  const isCloudOnly = workspace.local === false;

  const projectById = useMemo(
    () => new Map(listedWorkspace.projects.map(p => [p.id, p])),
    [listedWorkspace.projects],
  );

  const liveThreads = useMemo(
    () =>
      listedWorkspace.threads
        .filter(
          t => !t.archivedAt && !t.automationId && !t.reviewOf && !t.privateTo,
        )
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [listedWorkspace.threads],
  );

  const cloudThreads = useMemo(
    () => liveThreads.filter(t => t.placement === 'cloud'),
    [liveThreads],
  );

  const localThreads = useMemo(
    () => liveThreads.filter(t => t.placement !== 'cloud'),
    [liveThreads],
  );

  const filteredThreads = origin === 'cloud' ? cloudThreads : localThreads;

  const attentionThreads = useMemo(
    () => filteredThreads.filter(hasMark),
    [filteredThreads],
  );

  const recentThreads = useMemo(
    () => filteredThreads.filter(t => !hasMark(t)),
    [filteredThreads],
  );

  const cloudNeed = useMemo(() => sideNeed(cloudThreads), [cloudThreads]);
  const localNeed = useMemo(() => sideNeed(localThreads), [localThreads]);
  const inboxNeed = useMemo(() => sideNeed(liveThreads), [liveThreads]);
  const botsNeed = useMemo(() => sideNeed(botThreads), [botThreads]);

  const selectedProject = selectedProjectId
    ? projectById.get(selectedProjectId)
    : undefined;

  const cloudProjectWorkspace = useMemo(
    () => ({
      ...workspace,
      threads: workspace.threads.filter(t => t.placement === 'cloud'),
    }),
    [workspace],
  );

  const openThreadItem = (id: string, fromProject = false) => {
    setReturnToProject(fromProject);
    onOpenThread();
    void host.openThread(id);
    setScreen('content');
  };

  const startNewThread = (fromProject = false, projectId?: string) => {
    setReturnToProject(fromProject);
    onNewThread(projectId);
    setScreen('content');
  };

  const handleBack = () => {
    if (screen === 'project') {
      setScreen('root');
      setSelectedProjectId(null);

      return;
    }

    if (hasCover) {
      onLeaveCovers();
    }

    if (returnToProject && selectedProject) {
      setScreen('project');
    } else {
      setScreen('root');
    }
  };

  const contentTitle = showSettings
    ? 'Settings'
    : showingMemory
      ? memoryLabel || 'Memory'
      : showingUsage
        ? 'Usage'
        : editingProject === null
          ? 'New workspace'
          : editingProject
            ? editingProject.name
            : hubTitle
              ? hubTitle
              : showingChanges
                ? 'Review changes'
                : showingConflicts
                  ? 'Resolve conflicts'
                  : showingContext
                    ? 'Context'
                    : openBotOf
                      ? openBotOf.name
                      : thread?.title && thread.title !== 'New thread'
                        ? thread.title
                        : 'New thread';

  const isThreadView = !hasCover && Boolean(project) && !openBotOf;
  const isBotChat = !hasCover && Boolean(openBotOf);

  const headerSubtitle = isThreadView
    ? readOnly
      ? [project?.name, 'Local', 'Read-only'].filter(Boolean).join(' · ')
      : [project?.name, placeLabel].filter(Boolean).join(' · ')
    : isBotChat
      ? 'Bot'
      : null;

  const selectRootTab = (next: MobileTab) => {
    setTab(next);
    setScreen('root');
    setReturnToProject(false);
    if (hasCover) onLeaveCovers();
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-surface text-ink">
      {/* ROOT SCREENS (Inbox / Workspaces / Bots / More) */}
      {screen === 'root' && (
        <>
          <header className="shrink-0 border-b border-hairline-soft bg-surface pt-[env(safe-area-inset-top)]">
            <div className="flex h-12 items-center justify-between gap-2 px-4">
              <h1 className="type-small text-[15px] font-semibold tracking-[-0.01em] text-ink">
                {tab === 'inbox'
                  ? 'Inbox'
                  : tab === 'workspaces'
                    ? 'Workspaces'
                    : tab === 'bots'
                      ? 'Bots'
                      : 'More'}
              </h1>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  onClick={onOpenPalette}
                  aria-label="Search"
                  className="flex size-9 items-center justify-center rounded-lg text-muted-ink transition-colors hover:bg-floor-hover hover:text-ink"
                >
                  <SearchIcon size={16} />
                </button>
                {tab === 'inbox' && listedWorkspace.projects.length > 0 && (
                  <button
                    type="button"
                    onClick={() => startNewThread(false)}
                    aria-label="New thread"
                    className="flex size-9 items-center justify-center rounded-lg text-ink transition-colors hover:bg-floor-hover"
                  >
                    <ComposeIcon size={16} />
                  </button>
                )}
                {tab === 'workspaces' && (
                  <button
                    type="button"
                    onClick={() => {
                      onNewProject();
                      setScreen('content');
                    }}
                    aria-label="New workspace"
                    className="flex size-9 items-center justify-center rounded-lg text-ink transition-colors hover:bg-floor-hover"
                  >
                    <PlusIcon size={17} />
                  </button>
                )}
                {tab === 'bots' && (
                  <button
                    type="button"
                    onClick={() => {
                      onNewBot();
                      setScreen('content');
                    }}
                    aria-label="New bot"
                    className="flex size-9 items-center justify-center rounded-lg text-ink transition-colors hover:bg-floor-hover"
                  >
                    <PlusIcon size={17} />
                  </button>
                )}
              </div>
            </div>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {tab === 'inbox' && (
              <div className="flex flex-col pb-6">
                <div className="border-b border-hairline-soft/70 px-4 py-2.5">
                  <ThreadOriginFilter
                    value={origin}
                    onChange={next => {
                      setOrigin(next);
                      setRecentLimit(RECENT_PAGE);
                    }}
                    cloudCount={cloudThreads.length}
                    localCount={localThreads.length}
                    cloudDot={origin !== 'cloud' ? cloudNeed?.dot : undefined}
                    localDot={origin !== 'local' ? localNeed?.dot : undefined}
                  />
                  {origin === 'local' && isCloudOnly && (
                    <p className="mt-1.5 flex items-center gap-1.5 type-micro text-muted-soft">
                      <LaptopIcon size={11} className="shrink-0" />
                      Synced from your Mac · Read-only on web
                    </p>
                  )}
                </div>

                {attentionThreads.length > 0 && (
                  <section className="border-b border-hairline-soft pb-2">
                    <div className="px-4 pt-3 pb-1.5 type-caption font-medium text-muted-ink">
                      Needs attention · {attentionThreads.length}
                    </div>
                    <div className="flex flex-col">
                      {attentionThreads.map(t => (
                        <MobileThreadRow
                          key={t.id}
                          thread={t}
                          project={projectById.get(t.projectId)}
                          readOnly={isCloudOnly && t.placement !== 'cloud'}
                          onOpen={() => openThreadItem(t.id, false)}
                        />
                      ))}
                    </div>
                  </section>
                )}

                {filteredThreads.length === 0 ? (
                  <section>
                    <div className="flex flex-col items-start gap-2.5 px-4 py-8">
                      <p className="type-small text-muted-ink">
                        {listedWorkspace.projects.length === 0
                          ? 'Add a workspace to start a thread.'
                          : origin === 'cloud'
                            ? 'No cloud threads yet. Start one to run in the cloud.'
                            : 'No local threads synced yet.'}
                      </p>
                      <div className="flex flex-wrap items-center gap-2">
                        {(listedWorkspace.projects.length === 0 ||
                          origin === 'cloud') && (
                          <button
                            type="button"
                            onClick={() =>
                              listedWorkspace.projects.length === 0
                                ? (onNewProject(), setScreen('content'))
                                : startNewThread(false)
                            }
                            className="rounded-lg border border-hairline bg-surface-soft px-3 py-1.5 type-small font-medium text-ink"
                          >
                            {listedWorkspace.projects.length === 0
                              ? 'Add workspace'
                              : 'New cloud thread'}
                          </button>
                        )}
                        {origin === 'cloud' && localThreads.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setOrigin('local');
                              setRecentLimit(RECENT_PAGE);
                            }}
                            className="rounded-lg px-2.5 py-1.5 type-caption font-medium text-muted-ink hover:bg-floor-hover hover:text-ink"
                          >
                            View {localThreads.length} local{' '}
                            {localThreads.length === 1 ? 'thread' : 'threads'}
                          </button>
                        )}
                      </div>
                    </div>
                  </section>
                ) : recentThreads.length > 0 ? (
                  <section>
                    <div className="px-4 pt-3 pb-1.5 type-caption font-medium text-muted-ink">
                      Recent
                    </div>
                    <div className="flex flex-col">
                      {recentThreads.slice(0, recentLimit).map(t => (
                        <MobileThreadRow
                          key={t.id}
                          thread={t}
                          project={projectById.get(t.projectId)}
                          readOnly={isCloudOnly && t.placement !== 'cloud'}
                          onOpen={() => openThreadItem(t.id, false)}
                        />
                      ))}
                      {recentThreads.length > recentLimit && (
                        <button
                          type="button"
                          onClick={() => setRecentLimit(n => n + RECENT_PAGE)}
                          className="mx-4 mt-2 rounded-lg border border-hairline-soft py-2 type-caption font-medium text-muted-ink transition-colors hover:bg-floor-hover hover:text-ink"
                        >
                          Show more ({recentThreads.length - recentLimit} left)
                        </button>
                      )}
                      {recentLimit > RECENT_PAGE && (
                        <button
                          type="button"
                          onClick={() => setRecentLimit(RECENT_PAGE)}
                          className="mx-4 mt-1.5 py-1.5 type-caption text-muted-ink hover:text-ink"
                        >
                          Show fewer
                        </button>
                      )}
                    </div>
                  </section>
                ) : null}
              </div>
            )}

            {tab === 'workspaces' && (
              <div className="flex flex-col pb-6">
                {listedWorkspace.projects.length > 0 && (
                  <div className="border-b border-hairline-soft/70 px-4 py-2.5">
                    <ThreadOriginFilter
                      value={origin}
                      onChange={next => {
                        setOrigin(next);
                        setRecentLimit(RECENT_PAGE);
                      }}
                      cloudCount={cloudThreads.length}
                      localCount={localThreads.length}
                      cloudDot={origin !== 'cloud' ? cloudNeed?.dot : undefined}
                      localDot={origin !== 'local' ? localNeed?.dot : undefined}
                    />
                  </div>
                )}
                {listedWorkspace.projects.length === 0 ? (
                  <div className="flex flex-col items-start gap-2 px-4 py-8">
                    <p className="type-small text-muted-ink">
                      No workspaces connected yet.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        onNewProject();
                        setScreen('content');
                      }}
                      className="rounded-lg border border-hairline bg-surface-soft px-3 py-1.5 type-small font-medium text-ink"
                    >
                      Add workspace
                    </button>
                  </div>
                ) : (
                  listedWorkspace.projects.map(p => {
                    const pThreads = (threadsByProject.get(p.id) ?? []).filter(
                      t =>
                        !t.archivedAt &&
                        (origin === 'cloud'
                          ? t.placement === 'cloud'
                          : t.placement !== 'cloud'),
                    );

                    const need = sideNeed(pThreads);
                    const branch = cachedWorktreeStatus(
                      p.id,
                      homePlacement(listedWorkspace),
                    )?.branch;

                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() => {
                          setSelectedProjectId(p.id);
                          setScreen('project');
                        }}
                        className="flex min-h-13 items-center gap-3 border-b border-hairline-soft/70 px-4 py-2.5 text-left transition-colors active:bg-floor-hover"
                      >
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-hairline-soft bg-surface-soft">
                          <ProjectGlyph icon={p.icon} size={15} />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate type-small font-medium text-ink">
                              {p.name}
                            </span>
                            {need && (
                              <span
                                className={cn('shrink-0', need.dot)}
                                title={need.label}
                              />
                            )}
                          </div>
                          <div className="flex items-center gap-2 type-caption text-muted-ink">
                            {branch && (
                              <span className="inline-flex min-w-0 items-center gap-1 truncate">
                                <GitBranchIcon size={11} className="shrink-0" />
                                <span className="truncate">{branch}</span>
                              </span>
                            )}
                            <span>
                              {pThreads.length}{' '}
                              {pThreads.length === 1 ? 'thread' : 'threads'}
                            </span>
                          </div>
                        </div>
                        <ChevronRightIcon
                          size={15}
                          className="shrink-0 text-muted-soft"
                        />
                      </button>
                    );
                  })
                )}
              </div>
            )}

            {tab === 'bots' && (
              <div className="flex flex-col py-2 pb-6">
                {!(botsView?.bots.length ?? 0) ? (
                  <div className="flex flex-col items-start gap-2 px-4 py-8">
                    <p className="type-small text-muted-ink">
                      Your bots will appear here once created.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        onNewBot();
                        setScreen('content');
                      }}
                      className="rounded-lg border border-hairline bg-surface-soft px-3 py-1.5 type-small font-medium text-ink"
                    >
                      New bot
                    </button>
                  </div>
                ) : (
                  botsView!.bots.map(bot => {
                    const bThread = botThreads.find(t => t.id === bot.threadId);
                    const line =
                      botsView?.status?.[bot.id] ?? botsView?.last?.[bot.id];

                    const stateKey = bThread ? threadStateKey(bThread) : null;

                    return (
                      <div
                        key={bot.id}
                        className="flex min-h-14 items-center gap-2 border-b border-hairline-soft/70 pr-2 pl-4 transition-colors active:bg-floor-hover"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setReturnToProject(false);
                            onOpenBot(bot);
                            setScreen('content');
                          }}
                          className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left"
                        >
                          <BotFace
                            face={bot.face}
                            shape={bot.shape}
                            mood={moodOf(bThread)}
                            size={30}
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <span className="truncate type-small font-medium text-ink">
                                {bot.name}
                              </span>
                              {stateKey && (
                                <span
                                  className={cn('shrink-0', NEED_DOT[stateKey])}
                                />
                              )}
                            </div>
                            {line && (
                              <div className="truncate type-caption text-muted-ink">
                                {line}
                              </div>
                            )}
                          </div>
                        </button>
                        <button
                          type="button"
                          aria-label={`${bot.name} settings`}
                          onClick={() => {
                            setReturnToProject(false);
                            onBotSettings(bot);
                            setScreen('content');
                          }}
                          className="flex size-8 shrink-0 items-center justify-center rounded-lg text-muted-ink hover:bg-floor-hover hover:text-ink"
                        >
                          <Settings2Icon size={15} />
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {tab === 'more' && (
              <div className="flex flex-col gap-1 px-3 py-3">
                <MoreRow
                  icon={<BrainIcon size={16} />}
                  label="Memory"
                  badge={
                    memoryPendingCount > 0 ? String(memoryPendingCount) : null
                  }
                  onClick={() => {
                    onOpenMemory();
                    setScreen('content');
                  }}
                />
                <MoreRow
                  icon={<DollarSignIcon size={16} />}
                  label="Usage & spend"
                  meta={usageTotalLabel}
                  onClick={() => {
                    onOpenUsage();
                    setScreen('content');
                  }}
                />
                <MoreRow
                  icon={<SettingsIcon size={16} />}
                  label="Settings"
                  onClick={() => {
                    onOpenSettings();
                    setScreen('content');
                  }}
                />
                <div className="my-2 border-t border-hairline-soft" />
                <MoreRow
                  icon={<SearchIcon size={16} />}
                  label="Quick search"
                  onClick={onOpenPalette}
                />
              </div>
            )}
          </div>
        </>
      )}

      {/* PROJECT DETAIL SCREEN (reuses ProjectColumn for full branch/worktree git actions!) */}
      {screen === 'project' && selectedProject && (
        <>
          <header className="shrink-0 border-b border-hairline-soft bg-surface pt-[env(safe-area-inset-top)]">
            <div className="flex h-12 items-center gap-2 px-2">
              <button
                type="button"
                onClick={handleBack}
                aria-label="Back to Workspaces"
                className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-ink hover:bg-floor-hover hover:text-ink"
              >
                <ChevronLeftIcon size={18} />
              </button>
              <ProjectGlyph icon={selectedProject.icon} size={15} />
              <span className="min-w-0 flex-1 truncate type-small font-semibold text-ink">
                {selectedProject.name}
              </span>
              <button
                type="button"
                aria-label="New thread"
                onClick={() => startNewThread(true, selectedProject.id)}
                className="flex size-9 shrink-0 items-center justify-center rounded-lg text-ink hover:bg-floor-hover"
              >
                <ComposeIcon size={16} />
              </button>
              <button
                type="button"
                aria-label="Workspace settings"
                onClick={() => {
                  setReturnToProject(true);
                  onEditProject(selectedProject);
                  setScreen('content');
                }}
                className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-ink hover:bg-floor-hover hover:text-ink"
              >
                <Settings2Icon size={16} />
              </button>
            </div>
          </header>
          {(() => {
            const pAll = liveThreads.filter(
              t => t.projectId === selectedProject.id,
            );
            const pCloud = pAll.filter(t => t.placement === 'cloud');
            const pLocal = pAll.filter(t => t.placement !== 'cloud');

            return (
              <>
                <div className="shrink-0 border-b border-hairline-soft/70 bg-surface px-4 py-2.5">
                  <ThreadOriginFilter
                    value={origin}
                    onChange={setOrigin}
                    cloudCount={pCloud.length}
                    localCount={pLocal.length}
                    cloudDot={
                      origin !== 'cloud' ? sideNeed(pCloud)?.dot : undefined
                    }
                    localDot={
                      origin !== 'local' ? sideNeed(pLocal)?.dot : undefined
                    }
                  />
                  {origin === 'local' && isCloudOnly && (
                    <p className="mt-1.5 flex items-center gap-1.5 type-micro text-muted-soft">
                      <LaptopIcon size={11} className="shrink-0" />
                      Synced from your Mac · Read-only on web
                    </p>
                  )}
                </div>
                <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface">
                  {origin === 'cloud' ? (
                    <ProjectColumn
                      key={selectedProject.id}
                      project={selectedProject}
                      workspace={cloudProjectWorkspace}
                      onEditProject={(p, t) => {
                        setReturnToProject(true);
                        onEditProject(p, t);
                        setScreen('content');
                      }}
                      onOpenThread={() => {
                        setReturnToProject(true);
                        onOpenThread();
                        setScreen('content');
                      }}
                      onOpenConflicts={p => {
                        setReturnToProject(true);
                        onOpenConflicts(p);
                        setScreen('content');
                      }}
                      onOpenTerminal={p => {
                        setReturnToProject(true);
                        onOpenTerminal(p);
                        setScreen('content');
                      }}
                      onOpenCloudSettings={() => {
                        setReturnToProject(true);
                        onOpenSettings('cloud');
                        setScreen('content');
                      }}
                    />
                  ) : (
                    <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-6">
                      {pLocal.length === 0 ? (
                        <p className="px-4 py-8 type-small text-muted-ink">
                          No local threads synced in {selectedProject.name}.
                        </p>
                      ) : (
                        <div className="flex flex-col">
                          {pLocal.map(t => (
                            <MobileThreadRow
                              key={t.id}
                              thread={t}
                              project={selectedProject}
                              readOnly={isCloudOnly}
                              onOpen={() => openThreadItem(t.id, true)}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            );
          })()}
        </>
      )}

      {/* CONTENT SCREEN (Thread / Bot Chat / Settings / Memory / Usage / Review / Conflicts) */}
      {screen === 'content' && (
        <>
          <header className="shrink-0 border-b border-hairline-soft bg-surface pt-[env(safe-area-inset-top)]">
            <div className="flex h-12 items-center gap-1.5 px-2">
              <button
                type="button"
                onClick={handleBack}
                aria-label="Back"
                className="flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-ink transition-colors hover:bg-floor-hover hover:text-ink"
              >
                <ChevronLeftIcon size={18} />
              </button>
            <button
              type="button"
              disabled={!isThreadView || readOnly}
              onClick={() => isThreadView && !readOnly && setGitSheetOpen(true)}
              className={cn(
                'flex min-w-0 flex-1 flex-col items-start text-left',
                isThreadView && !readOnly && 'cursor-pointer',
              )}
            >
              <span className="w-full truncate type-small font-medium text-ink">
                {contentTitle}
              </span>
              {headerSubtitle && (
                <span className="flex w-full items-center gap-1 truncate type-caption text-muted-ink">
                  {isThreadView &&
                    (readOnly ? (
                      <LaptopIcon size={10} className="shrink-0" />
                    ) : (
                      <GitBranchIcon size={10} className="shrink-0" />
                    ))}
                  <span className="truncate">{headerSubtitle}</span>
                </span>
              )}
            </button>

            {isThreadView && !readOnly && (
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => setGitSheetOpen(true)}
                  aria-label="Git & branch actions"
                  className={cn(
                    'relative flex h-8 items-center gap-1 rounded-lg border px-2 type-caption font-medium transition-colors',
                    conflictsCount > 0
                      ? 'border-destructive/40 bg-destructive/10 text-destructive'
                      : 'border-hairline bg-surface-soft text-ink hover:bg-floor-hover',
                  )}
                >
                  {conflictsCount > 0 ? (
                    <AlertTriangleIcon size={13} />
                  ) : (
                    <GitBranchIcon size={13} className="text-muted-ink" />
                  )}
                  {conflictsCount > 0
                    ? conflictsCount
                    : changesCount > 0
                      ? changesCount
                      : 'Git'}
                </button>
                {panelAllowed && (
                  <button
                    type="button"
                    onClick={() => setToolsSheetOpen(true)}
                    aria-label="Workspace tools"
                    className="flex size-9 items-center justify-center rounded-lg text-muted-ink transition-colors hover:bg-floor-hover hover:text-ink"
                  >
                    <PanelRightIcon size={16} />
                  </button>
                )}
              </div>
            )}

            {isBotChat && openBotOf && (
              <div className="flex shrink-0 items-center gap-0.5">
                {botPanelAllowed && (
                  <button
                    type="button"
                    onClick={() => setBotSheetOpen(true)}
                    aria-label="Bot requests and folders"
                    className="flex size-9 items-center justify-center rounded-lg text-muted-ink hover:bg-floor-hover hover:text-ink"
                  >
                    <PanelRightIcon size={16} />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onBotSettings(openBotOf)}
                  aria-label="Bot settings"
                  className="flex size-9 items-center justify-center rounded-lg text-muted-ink hover:bg-floor-hover hover:text-ink"
                >
                  <Settings2Icon size={16} />
                </button>
              </div>
            )}

            {showingMemory && (
              <button
                type="button"
                onClick={() => setMemoryNavOpen(true)}
                className="flex h-8 shrink-0 items-center rounded-md border border-hairline bg-surface-soft px-2.5 type-caption font-medium text-ink"
              >
                Topics
              </button>
            )}
            </div>
          </header>

          {/* Horizontal sub-navigation for Settings & Project Settings */}
          {showSettings && !showingMemory && (
            <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-hairline-soft bg-surface px-3 py-1.5 [scrollbar-width:none]">
              {settingsTabs.map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSettingsTab(t.id)}
                  className={cn(
                    'flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 type-caption font-medium transition-colors',
                    settingsTab === t.id
                      ? 'bg-selected text-ink'
                      : 'text-muted-ink hover:bg-floor-hover hover:text-ink',
                  )}
                >
                  <t.icon size={12} />
                  {t.label}
                </button>
              ))}
            </div>
          )}

          {editingProject && (
            <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-hairline-soft bg-surface px-3 py-1.5 [scrollbar-width:none]">
              {PROJECT_TABS.map(t => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onProjectTab(t.id)}
                  className={cn(
                    'flex shrink-0 items-center gap-1.5 rounded-md px-2.5 py-1 type-caption font-medium transition-colors',
                    projectTab === t.id
                      ? 'bg-selected text-ink'
                      : 'text-muted-ink hover:bg-floor-hover hover:text-ink',
                  )}
                >
                  <t.icon size={12} />
                  {t.label}
                </button>
              ))}
            </div>
          )}

          <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden pb-[env(safe-area-inset-bottom)]">
            {mainContent}
          </div>
        </>
      )}

      {/* PERSISTENT BOTTOM TAB BAR (shown on Root tabs) */}
      {screen === 'root' && (
        <nav
          aria-label="Primary navigation"
          className="flex shrink-0 items-stretch border-t border-hairline-soft bg-surface pb-[env(safe-area-inset-bottom)]"
        >
          <BottomTabButton
            active={tab === 'inbox'}
            icon={<InboxIcon size={18} />}
            label="Inbox"
            dot={inboxNeed?.dot}
            onClick={() => selectRootTab('inbox')}
          />
          <BottomTabButton
            active={tab === 'workspaces'}
            icon={<FolderIcon size={18} />}
            label="Workspaces"
            onClick={() => selectRootTab('workspaces')}
          />
          <BottomTabButton
            active={tab === 'bots'}
            icon={<BotIcon size={18} />}
            label="Bots"
            dot={botsNeed?.dot}
            onClick={() => selectRootTab('bots')}
          />
          <BottomTabButton
            active={tab === 'more'}
            icon={<EllipsisIcon size={18} />}
            label="More"
            badge={memoryPendingCount > 0 ? memoryPendingCount : undefined}
            onClick={() => selectRootTab('more')}
          />
        </nav>
      )}

      {/* GIT & BRANCH ACTIONS SHEET */}
      {project && (
        <MobileGitSheet
          open={gitSheetOpen}
          onClose={() => setGitSheetOpen(false)}
          project={project}
          threads={workspace.threads}
          place={place}
          branchLabel={placeLabel}
          conflictsCount={conflictsCount}
          onOpenConflicts={place ? () => onOpenConflicts(place) : undefined}
          onReviewAll={onReviewAll}
          sourceControl={sourceControl}
        />
      )}

      {/* WORKSPACE TOOLS SHEET (Files / Changes / Agents / Ports + Context) */}
      {panelAllowed && (
        <MobileSheet
          open={toolsSheetOpen}
          onClose={() => setToolsSheetOpen(false)}
          title="Workspace"
          subtitle={project?.name}
          tall
          headerRight={
            <button
              type="button"
              onClick={() => {
                setToolsSheetOpen(false);
                onOpenContext();
              }}
              className="rounded-md border border-hairline bg-surface-soft px-2 py-1 type-caption font-medium text-muted-ink hover:text-ink"
            >
              Context
            </button>
          }
        >
          <div className="flex shrink-0 gap-1 border-b border-hairline-soft px-3 py-2">
            {shownPanelTabs.map(t => (
              <button
                key={t}
                type="button"
                onClick={() => onPanelTab(t)}
                className={cn(
                  'rounded-md px-2.5 py-1 type-caption font-medium transition-colors',
                  activePanelTab === t
                    ? 'bg-selected text-ink'
                    : 'text-muted-ink hover:bg-floor-hover hover:text-ink',
                )}
              >
                {PANEL_TAB_LABELS[t]}
                {t === 'changes' && changesCount > 0 && (
                  <span className="ml-1 text-muted-ink tabular-nums">
                    {changesCount}
                  </span>
                )}
              </button>
            ))}
          </div>
          <div
            role="presentation"
            className="flex min-h-0 flex-1 flex-col overflow-hidden"
            onClick={e => {
              // Close sheet automatically if user opens a file from the tree
              if (
                activePanelTab === 'files' &&
                (e.target as HTMLElement).closest('button[data-file-path]')
              ) {
                setToolsSheetOpen(false);
              }
            }}
          >
            {panels[activePanelTab]}
          </div>
        </MobileSheet>
      )}

      {/* BOT PANEL SHEET */}
      {botPanelAllowed && openBotOf && (
        <MobileSheet
          open={botSheetOpen}
          onClose={() => setBotSheetOpen(false)}
          title={openBotOf.name}
          tall
        >
          <div className="shrink-0 border-b border-hairline-soft px-2 py-1">
            {botPanelHeader}
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            {botPanelBody}
          </div>
        </MobileSheet>
      )}

      {/* MEMORY TOPICS SHEET */}
      {showingMemory && (
        <MobileSheet
          open={memoryNavOpen}
          onClose={() => setMemoryNavOpen(false)}
          title="Memory"
          tall
        >
          <div
            role="presentation"
            className="flex min-h-0 flex-1 flex-col p-2"
            onClick={() => setMemoryNavOpen(false)}
          >
            {memoryNav}
          </div>
        </MobileSheet>
      )}
    </div>
  );
}

function ThreadOriginFilter({
  value,
  onChange,
  cloudCount,
  localCount,
  cloudDot,
  localDot,
}: {
  value: 'cloud' | 'local';
  onChange: (next: 'cloud' | 'local') => void;
  cloudCount: number;
  localCount: number;
  cloudDot?: string;
  localDot?: string;
}) {
  return (
    <div
      role="tablist"
      aria-label="Thread location"
      className="flex w-full items-center gap-1 rounded-lg bg-surface-soft p-0.5"
    >
      <button
        type="button"
        role="tab"
        aria-selected={value === 'cloud'}
        onClick={() => onChange('cloud')}
        className={cn(
          'flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 type-caption font-medium transition-colors',
          value === 'cloud'
            ? 'bg-surface text-ink shadow-2xs'
            : 'text-muted-ink hover:text-ink',
        )}
      >
        <CloudIcon size={12} className="shrink-0" />
        <span>Cloud</span>
        <span className="text-[11px] text-muted-soft tabular-nums">
          {cloudCount}
        </span>
        {cloudDot && <span className={cn('shrink-0', cloudDot)} aria-hidden />}
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={value === 'local'}
        onClick={() => onChange('local')}
        className={cn(
          'flex flex-1 items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 type-caption font-medium transition-colors',
          value === 'local'
            ? 'bg-surface text-ink shadow-2xs'
            : 'text-muted-ink hover:text-ink',
        )}
      >
        <LaptopIcon size={12} className="shrink-0" />
        <span>Local</span>
        <span className="text-[11px] text-muted-soft tabular-nums">
          {localCount}
        </span>
        {localDot && <span className={cn('shrink-0', localDot)} aria-hidden />}
      </button>
    </div>
  );
}

function MobileThreadRow({
  thread,
  project,
  readOnly = false,
  onOpen,
}: {
  thread: ThreadSummary;
  project: Project | undefined;
  readOnly?: boolean;
  onOpen: () => void;
}) {
  const stateKey = threadStateKey(thread);
  const worktree = thread.worktreeId
    ? project?.worktrees.find(w => w.id === thread.worktreeId)
    : undefined;

  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-14 w-full items-start gap-3 border-b border-hairline-soft/60 px-4 py-2.5 text-left transition-colors active:bg-floor-hover"
    >
      <span className="mt-1.5 flex size-3 shrink-0 items-center justify-center">
        {stateKey ? (
          <span className={NEED_DOT[stateKey]} />
        ) : (
          <span className="size-1.5 rounded-full bg-hairline-strong/50" />
        )}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-2">
          <span className="truncate type-small font-medium text-ink">
            {thread.title && thread.title !== 'New thread'
              ? thread.title
              : 'New thread'}
          </span>
          <span className="shrink-0 type-caption text-muted-soft tabular-nums">
            {relativeTime(thread.updatedAt)}
          </span>
        </div>
        <div className="mt-0.5 flex items-center gap-2 type-caption text-muted-ink">
          {project && <span className="truncate">{project.name}</span>}
          {worktree && (
            <span className="inline-flex min-w-0 items-center gap-0.5 truncate text-muted-soft">
              <GitBranchIcon size={10} className="shrink-0" />
              <span className="truncate">{worktree.name}</span>
            </span>
          )}
          {stateKey ? (
            <span
              className={cn(
                'ml-auto shrink-0 rounded-full px-1.5 py-0.25 text-[10px] font-medium',
                stateKey === 'waiting'
                  ? 'bg-attention-ring/40 text-attention-ink'
                  : stateKey === 'interrupted'
                    ? 'bg-danger/15 text-danger'
                    : 'bg-surface-soft text-muted-ink',
              )}
            >
              {STATUS_LABEL[stateKey]}
            </span>
          ) : readOnly ? (
            <span className="ml-auto shrink-0 rounded-full bg-surface-soft px-1.5 py-0.25 text-[10px] font-medium text-muted-soft">
              Read-only
            </span>
          ) : null}
        </div>
      </div>
    </button>
  );
}

function MoreRow({
  icon,
  label,
  meta,
  badge,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  meta?: string | null;
  badge?: string | null;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-floor-hover active:bg-selected"
    >
      <span className="text-muted-ink">{icon}</span>
      <span className="min-w-0 flex-1 type-small font-medium text-ink">
        {label}
      </span>
      {meta && (
        <span className="type-caption text-muted-ink tabular-nums">{meta}</span>
      )}
      {badge && (
        <span className="rounded-full bg-attention px-1.5 py-0.5 text-[10px] font-semibold text-surface tabular-nums">
          {badge}
        </span>
      )}
      <ChevronRightIcon size={15} className="shrink-0 text-muted-soft" />
    </button>
  );
}

function BottomTabButton({
  active,
  icon,
  label,
  dot,
  badge,
  onClick,
}: {
  active: boolean;
  icon: ReactNode;
  label: string;
  dot?: string;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'relative flex flex-1 flex-col items-center justify-center gap-0.5 py-2 transition-colors',
        active ? 'text-ink' : 'text-muted-ink',
      )}
    >
      <span className="relative">
        {icon}
        {dot && (
          <span className={cn('absolute -top-0.5 -right-1', dot)} aria-hidden />
        )}
        {!dot && badge !== undefined && badge > 0 && (
          <span className="absolute -top-1 -right-2 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-attention px-1 text-[9px] font-semibold text-surface tabular-nums">
            {badge > 9 ? '9+' : badge}
          </span>
        )}
      </span>
      <span className="text-[10px] font-medium leading-tight">{label}</span>
    </button>
  );
}
