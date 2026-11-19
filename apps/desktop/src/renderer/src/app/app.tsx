import type {Checkout} from '@n8n-loop/protocol/host-api/inputs';
import type {Project} from '@n8n-loop/protocol/host-api/types';
import {
  CircleAlertIcon,
  FileDiffIcon,
  GaugeIcon,
  GitMergeIcon,
  LayersIcon,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {CSSProperties} from 'react';

import {PaperclipIcon, SpinnerIcon} from '@/components/icons';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {AgentSessionsPanel} from '@/features/agent-sessions/agent-sessions-panel';
import {
  type ArtifactFix,
  ArtifactsContext,
  type ArtifactsContextValue,
  ArtifactView,
  collectArtifacts,
  shapesArtifacts,
  CommandView,
  FileView,
  ProjectTree,
  versionAt,
} from '@/features/artifacts';
import {
  HubNav,
  type HubView,
  inboxCounts,
  inboxItems,
  runNumber,
  useAutomations,
} from '@/features/automations';
import {AgentPanel} from '@/features/browser/agent-panel';
import {BrowserPeek} from '@/features/browser/browser-peek';
import {browserTitle, BrowserView} from '@/features/browser/browser-view';
import {
  anchor,
  ChangesBar,
  fileChanges,
  touchesFiles,
  fileStatus,
  GuideNav,
  type ReviewMode,
  ReviewNav,
  SourceControl,
  useFileDiffs,
  useGitState,
  useIndex,
  useReview,
  withOtherFiles,
} from '@/features/changes';
import {ChecksPanel} from '@/features/checks/checks-panel';
import {appCommands} from '@/features/command-palette/app-commands';
import {CommandPalette} from '@/features/command-palette/command-palette';
import {QuickOpen} from '@/features/command-palette/quick-open';
import {
  Composer,
  ComposerControls,
  ComposerDock,
  GitQueueBar,
  QueueBar,
  useAttachments,
  useFileDrop,
  WorkspaceLine,
} from '@/features/composer';
import {
  ContextPanel,
  ContextToggle,
  textOf,
  useThreadContext,
  observationsAt,
  windowAt,
} from '@/features/context-meter';
import {useFindShortcut} from '@/features/find/use-find-shortcut';
import {BackdropHostContext} from '@/features/home';
import {useMcpIcons} from '@/features/mcp';
import {MemoryNav, type MemoryView, useMemory} from '@/features/memory';
import {Onboarding} from '@/features/onboarding';
import {PortsPanel} from '@/features/ports/ports-panel';
import type {ProjectTabId} from '@/features/projects';
import {SETTINGS_TABS, type SettingsTabId} from '@/features/settings';
import {
  Sidebar,
  SidebarResizeHandle,
  useSidebarOpen,
  useSidebarWidth,
} from '@/features/sidebar';
import {useSkills} from '@/features/skills';
import {TabPath, ToolView} from '@/features/tabs';
import {
  canExport,
  ExportDialog,
  ImportDialog,
  openExport,
  openImport,
} from '@/features/thread-bundle';
import {awaitingUser, JobBar} from '@/features/transcript';
import {
  KeyErrorCard,
  KeyFixContext,
} from '@/features/transcript/key-error-card';
import {isAuthError} from '@/features/transcript/transcript-reducer';
import {UsageCard, useUsage} from '@/features/usage';
import {totalCost} from '@/lib/cost';
import {host, local as localApi, NEW_THREAD_EVENT} from '@/lib/host';
import {openPlace, type Place, placeKey, samePlace} from '@/lib/places';
import {cn} from '@/lib/utils';

import {AppLoading} from './app-loading';
import {AppRail} from './app-rail';
import {MainPage, type MainPageKind} from './main-page';
import type {PanelShortcut} from './panel-shortcut';
import {
  BAR_POSITIONS,
  type BarPosition,
  type PanelBadge,
  PANEL_TABS,
  type PanelTab,
  PanelTabs,
  PanelTitle,
  RightPanel,
  usePanelWidth,
} from './right-panel';
import {Titlebar} from './titlebar';
import {useAppShortcuts} from './use-app-shortcuts';
import {useAppState} from './use-app-state';
import {useCloudProgress} from './use-cloud-progress';
import {useItemsDerived} from './use-items-derived';
import {isHubPage, type NavLocation, useNavHistory} from './use-nav-history';
import {usePlace} from './use-place';
import {useScrollFade} from './use-scroll-fade';
import {
  isBoolean,
  isNullableString,
  oneOf,
  useStoredState,
} from './use-stored-state';
import {useThreadTabs} from './use-thread-tabs';
import {useUpdateNotice} from './use-update-notice';
import {coverOf, frontCover, type ThreadPage, useView} from './use-view';
import {WindowBar} from './window-bar';

export function App() {
  // Terminals and tabs need a host on this machine; without one their buttons are hidden.
  const local = localApi();

  // Where the user is: the thread's page, the pages over it and the tab in front. It survives a refresh, and so do
  // the settings tab, provider page and memory view below, which say where in those pages.
  const [view, dispatch] = useView();
  const rail = coverOf(view, 'rail');
  const showSettings = Boolean(rail);
  const showingMemory = rail?.page === 'memory';
  const showUsage = Boolean(coverOf(view, 'usage'));
  const editor = coverOf(view, 'project')?.editor;
  const activeTabId = view.tab;
  const showChanges = view.page.kind === 'changes';
  const showContext = view.page.kind === 'context';

  const setActiveTabId = useCallback(
    (tab: string | null) => dispatch({type: 'tab', tab}),
    [dispatch],
  );

  const openPage = (page: ThreadPage) => dispatch({type: 'open-page', page});
  const closePage = (kind: ThreadPage['kind']) =>
    dispatch({type: 'close-page', kind});

  // First-run setup covers the app until it's finished or skipped; shown while no model has a key.
  const [onboarding, setOnboarding] = useState(false);

  const [settingsTab, setSettingsTab] = useStoredState<SettingsTabId>(
    'rokura.settingsTab',
    'models',
    oneOf(SETTINGS_TABS.map(t => t.id)),
  );

  // The provider page open under Models, by credential id.
  const [settingsProvider, setSettingsProvider] = useStoredState<string | null>(
    'rokura.settingsProvider',
    null,
    isNullableString,
  );

  const [memoryView, setMemoryView] = useStoredState<MemoryView>(
    'rokura.memoryView',
    'scope:user',
    (v): v is MemoryView =>
      v === 'pending' ||
      v === 'thread' ||
      (typeof v === 'string' && v.startsWith('scope:')),
  );

  const [contextOpen, setContextOpen] = useState(false);
  // A finished browser task's panel the user closed; a new task shows again.
  const [hiddenAsk, setHiddenAsk] = useState<string | null>(null);
  // An agent commit asked for from the review page, for the changes bar to show once it's back.
  const [agentCommitAsked, setAgentCommitAsked] = useState(false);
  const [pageRef, pageFade] = useScrollFade<HTMLElement>();
  // An artifact's tab puts its versions over the sidebar while it's in front.
  const [artifactSidebarHost, setArtifactSidebarHost] =
    useState<HTMLDivElement | null>(null);

  // Behind the page and edge to edge with the card, past the scrollbar gutter the page reserves.
  const [backdropHost, setBackdropHost] = useState<HTMLDivElement | null>(null);
  // Files first; the guide is opened by choice, per thread.
  const [reviewMode, setReviewMode] = useState<ReviewMode>('files');
  // The project the sidebar asked to open the artefacts page in: it opens once that project's thread is shown,
  // since showing another thread closes the conversation's pages.
  const artifactsAfterSwitch = useRef<string | null>(null);

  const [sidebarOpen, toggleSidebar] = useSidebarOpen();
  const sidebarWidth = useSidebarWidth();
  // The editor-style panel on the page's right: the project's files, agent sessions, source control, checks and ports.
  const [panelOpen, setPanelOpen] = useStoredState(
    'rokura.panel',
    false,
    isBoolean,
  );

  const [panelTab, setPanelTab] = useStoredState<PanelTab>(
    'rokura.panel.tab',
    'files',
    oneOf(PANEL_TABS),
  );

  const panelWidth = usePanelWidth();
  const [barPosition, setBarPosition] = useStoredState<BarPosition>(
    'rokura.panel.bar',
    'top',
    oneOf(BAR_POSITIONS),
  );

  // How the checkout's pull request checks stand, for the Checks tab's dot; reported by the tab once it's opened.
  const [checksStatus, setChecksStatus] = useState<Exclude<
    PanelBadge,
    number
  > | null>(null);

  // Whether the checkout's branch has a pull request, for Source Control's main button; reported once Checks loads it.
  const [hasPr, setHasPr] = useState<boolean | null>(null);

  // Bumped by Cmd+Shift+F, so the file tree opens its search.
  const [fileSearch, setFileSearch] = useState(0);

  // Code review lists its files in the right panel, so opening it opens the panel on them.
  const openChanges = () => {
    openPage({kind: 'changes'});
    setPanelOpen(true);
    setPanelTab('changes');
  };

  const {
    settings,
    setSettings,
    workspace,
    session,
    transcript,
    transcriptStore,
    queued,
    sending,
    restored,
    clearRestored,
    draft,
    send,
    queue,
    actOnQueued,
    answer,
    stop,
    fork,
  } = useAppState({
    onSettingsLoaded: s => {
      if (s.models.every(m => m.keySource === 'missing')) setOnboarding(true);
    },
    onSessionShown: (info, navigated, replaced) => {
      // A session refresh (settings, a running turn) stays on this page. Opening another thread leaves it, except
      // that archiving or deleting the open thread from a list (the project page, the inbox) keeps that list in view.
      if (!navigated) return;
      dispatch({type: 'thread-shown', keepCovers: replaced});
      setContextOpen(false);
      setReviewMode('files');

      if (
        artifactsAfterSwitch.current &&
        artifactsAfterSwitch.current === info.projectId
      ) {
        artifactsAfterSwitch.current = null;
        dispatch({type: 'open-page', page: {kind: 'new-artifact'}});
      }
    },
  });

  // Each thread keeps its own unsent text and files; a blank thread keeps one per project.
  const draftKey = session?.threadId ?? `new:${session?.projectId ?? ''}`;
  const attachments = useAttachments(draftKey);
  const drop = useFileDrop(attachments.add);
  const mcpIcons = useMcpIcons();
  const {view: skillsView} = useSkills(session?.projectId ?? null);
  const usage = useUsage(workspace);
  const automations = useAutomations();
  const memory = useMemory();
  const contextThread =
    showContext && !showSettings && !showUsage && editor === undefined
      ? (session?.threadId ?? null)
      : null;

  const threadContext = useThreadContext(contextThread);

  // An artifact's Fix it: sends straight away, or queues behind the running turn, replacing a queued fix for the same
  // version instead of piling up another.
  const busy = transcript.running || sending;
  const threadId = session?.threadId ?? null;
  const artifactFix = useMemo((): ArtifactFix => {
    const waiting = (key: string) =>
      queued.find(m => !m.steering && m.text.includes(key));

    return {
      busy,
      send: (text: string, key: string) => {
        if (!busy || !threadId) return void send(text, []);
        const old = waiting(key);

        void (async () => {
          if (old) await actOnQueued(old.id, 'remove');
          await queue(text, []);
        })();
      },
      queued: (key: string) => !!waiting(key),
      unqueue: (key: string) => {
        const old = waiting(key);
        if (old) void actOnQueued(old.id, 'remove');
      },
    };
  }, [busy, queued, threadId, send, queue, actOnQueued]);

  // The pages the agent showed in this thread, and the ones open in tabs.
  const artifacts = useItemsDerived(
    transcript.items,
    shapesArtifacts,
    collectArtifacts,
  );

  // The right panel's file tree and the file tabs it opens are keyed by thread, or by project on a new thread's page,
  // so files can be browsed before the first message.
  const explorerKey =
    threadId ?? (session?.projectId ? `new:${session.projectId}` : null);

  const where = usePlace(workspace, session, transcript.running);
  const {worktreeId: placeWorktreeId, placement, cloudThread} = where;
  const conflicts = where.conflicts;
  const projectId = session?.projectId ?? null;
  const currentProject = workspace?.projects.find(p => p.id === projectId);
  const place: Place | null = currentProject ? where.place : null;

  // Nothing on this computer (files, terminals, ports) belongs to a thread or checkout in the cloud.
  const cloudHere = cloudThread || placement === 'cloud';

  const tabs = useThreadTabs({
    threadId,
    explorerKey,
    place,
    projectId,
    worktreeId: placeWorktreeId,
    artifacts,
    items: transcript.items,
    running: transcript.running,
    local,
    activeTabId,
    setActiveTabId,
  });

  const {
    artifactTabs,
    fileTabs,
    commandTabs,
    browserTabs,
    toolTabs,
    selectTab,
    closeTab,
    openProjectFile,
  } = tabs;

  const openArtifactTab = artifactTabs.open;
  const openFileTab = fileTabs.open;
  const openCommandTab = commandTabs.open;

  const artifactsContext = useMemo(
    (): ArtifactsContextValue => ({
      threadId,
      artifacts,
      onDraft: draft,
      fix: artifactFix,
      open: at => setActiveTabId(openArtifactTab(at)),
      // A project file opens shown in the file tree; a cloud thread has no tree, so its tab names the path as given.
      openFile: threadId
        ? path => {
            if (cloudThread) {
              setActiveTabId(openFileTab(path));

              return;
            }

            void host.findFile(path).then(
              found =>
                setActiveTabId(
                  found
                    ? openProjectFile(`${found.folder}/${found.relative}`)
                    : openFileTab(path),
                ),
              () => setActiveTabId(openFileTab(path)),
            );
          }
        : undefined,
      openCommand: threadId
        ? (callId, command) => setActiveTabId(openCommandTab(callId, command))
        : undefined,
    }),
    [
      threadId,
      artifacts,
      draft,
      artifactFix,
      openArtifactTab,
      openFileTab,
      openCommandTab,
      openProjectFile,
      cloudThread,
      setActiveTabId,
    ],
  );

  const allChanges = useItemsDerived(
    transcript.items,
    touchesFiles,
    fileChanges,
  );

  const warnShared = Boolean(currentProject?.warnSharedCommits);
  // What git works on: the thread, or before a new thread starts, the checkout it will work in.
  const draftProjectId = threadId ? null : session?.projectId;
  const gitAt = useMemo<Checkout | null>(
    () =>
      threadId ??
      (draftProjectId && !cloudHere
        ? {projectId: draftProjectId, worktreeId: placeWorktreeId}
        : null),
    [threadId, draftProjectId, cloudHere, placeWorktreeId],
  );

  const git = useGitState(gitAt, allChanges, transcript.running, warnShared);

  // Only what changed since the last commit: committed files drop out, and come back when edited again.
  const changes = useMemo(() => {
    if (!git.state) return allChanges;
    const pending = new Set(git.state.uncommittedPaths);

    return allChanges.filter(c => pending.has(c.path));
  }, [allChanges, git.state]);

  // "View all" lists the checkout's other uncommitted files after the thread's; only then are they loaded.
  const pageAll = view.page.kind === 'changes' && view.page.all === true;
  const index = useIndex(pageAll ? gitAt : null, changes, git, cloudHere);
  const pageChanges = useMemo(
    () =>
      pageAll
        ? withOtherFiles(changes, [...index.working, ...index.staged])
        : changes,
    [pageAll, changes, index],
  );

  const diffs = useFileDiffs(
    session?.threadId ?? null,
    pageChanges,
    git.version,
  );

  const reviewState = useReview(
    session?.threadId ?? null,
    diffs,
    useMemo(() => changes.map(c => c.path), [changes]),
  );

  const review = reviewState.comments;
  const viewed = reviewState.viewed;

  const statuses = useMemo(
    () =>
      new Map(
        [...diffs].flatMap(([path, d]) =>
          fileStatus(d) ? [[path, fileStatus(d)!] as const] : [],
        ),
      ),
    [diffs],
  );

  // A project page closes when its project is removed.
  useEffect(() => {
    if (!workspace || !editor?.projectId) return;
    if (!workspace.projects.some(p => p.id === editor.projectId))
      dispatch({type: 'uncover', kind: 'project'});
  }, [workspace, editor, dispatch]);

  const history = useNavHistory(
    {
      thread: session?.threadId ?? null,
      view,
      settingsTab,
      settingsProvider,
      memoryView,
    },
    (l: NavLocation) => {
      const tab = l.view.tab;
      const projectEditor = coverOf(l.view, 'project')?.editor;

      // No thread (startup, a new unsaved thread) can't be reopened, so it's only reachable while still on none. The
      // Inbox and Automations pages don't need theirs: they come back over whatever thread is open.
      return (
        (isHubPage(l) ||
          (l.thread === null
            ? !session?.threadId
            : (workspace?.threads.some(t => t.id === l.thread) ?? false))) &&
        (tab === null || l.thread !== session?.threadId || tabs.tabOpen(tab)) &&
        (!projectEditor?.projectId ||
          (workspace?.projects.some(p => p.id === projectEditor.projectId) ??
            false))
      );
    },
    (l: NavLocation) => {
      setSettingsTab(l.settingsTab as SettingsTabId);
      setSettingsProvider(l.settingsProvider);
      setMemoryView(l.memoryView as MemoryView);
      const tab = l.view.tab && tabs.tabOpen(l.view.tab) ? l.view.tab : null;
      dispatch({type: 'restore', view: {...l.view, tab}});

      if (l.view.page.kind === 'changes') {
        setPanelOpen(true);
        setPanelTab('changes');
      }
    },
  );

  // Cmd+P opens a file by name, only where the project's files are.
  const canQuickOpen =
    Boolean(explorerKey) && !cloudThread && placement !== 'cloud';

  // Read by the shortcuts once they're set up below; assigned each render with what's on screen then.
  const keys = useRef<{
    toggleTerminal(): void;
    close(): void;
    panel(action: PanelShortcut): boolean;
  }>({
    toggleTerminal: () => {},
    close: () => window.close(),
    panel: () => false,
  });

  const {paletteOpen, setPaletteOpen, quickOpen, setQuickOpen} =
    useAppShortcuts({
      local,
      canQuickOpen,
      onToggleTerminal: () => keys.current.toggleTerminal(),
      onCloseKey: () => keys.current.close(),
      onPanelKey: action => keys.current.panel(action),
    });

  // Cmd+F finds in the window, as in Chrome; an open search follows the window to whatever it shows next.
  useFindShortcut(
    JSON.stringify([
      session?.threadId ?? null,
      activeTabId,
      showSettings,
      rail?.page ?? 'settings',
      showUsage,
      showChanges,
      editor ? [editor.projectId, editor.tab] : null,
    ]),
  );

  const cloudProgress = useCloudProgress(session?.threadId ?? null);

  // Settings overlays the current view, so closing it returns to where the user was.
  const openSettings = (tab?: SettingsTabId) => {
    if (tab) setSettingsTab(tab);
    dispatch({type: 'cover', cover: {kind: 'rail', page: 'settings'}});
  };

  useUpdateNotice(local, () => openSettings('updates'));

  // Starting a thread from anywhere leaves the page covering the thread view (Inbox, Automations, Usage, Settings).
  useEffect(() => {
    const leave = () => dispatch({type: 'leave'});
    window.addEventListener(NEW_THREAD_EVENT, leave);

    return () => window.removeEventListener(NEW_THREAD_EVENT, leave);
  }, [dispatch]);

  if (!settings || !workspace || !session) return <AppLoading />;
  if (onboarding)
    return (
      <Onboarding
        settings={settings}
        onSettings={setSettings}
        onDone={() => setOnboarding(false)}
      />
    );

  const editingProject: Project | null | undefined = !editor
    ? undefined
    : editor.projectId === null
      ? null
      : workspace.projects.find(p => p.id === editor.projectId);

  const projectTab = editor?.tab ?? 'threads';

  const project = currentProject;
  const thread = workspace.threads.find(t => t.id === session.threadId);
  const ready = Boolean(project && !session.error);
  const front = frontCover(view);
  // Usage, like settings, overlays the current view, so closing it returns to where the user was.
  const showingUsage = front?.kind === 'usage';
  // The Inbox and Automations pages cover the thread the same way.
  const hubPage = front?.kind === 'hub' ? front.hub : null;
  // Tabs and the thread's pages sit in the thread area; any cover hides them.
  const showingThreadArea = Boolean(project) && !front;

  // While a page covers the thread (Inbox, Automations, Usage), the sidebar shows no thread or project as open.
  const sidebarWorkspace =
    hubPage || showingUsage
      ? {...workspace, activeProjectId: null, activeThreadId: null}
      : workspace;

  // The conflicts page belongs to one checkout, and shows while that checkout is in view.
  const showingConflicts =
    showingThreadArea &&
    view.page.kind === 'conflicts' &&
    view.page.place === where.key;

  const showingNewArtifact =
    showingThreadArea && view.page.kind === 'new-artifact';

  const showingContextPage =
    showingThreadArea && showContext && Boolean(session.threadId);

  const showingChanges =
    showingThreadArea &&
    showChanges &&
    pageChanges.length > 0 &&
    Boolean(session.threadId);

  const {active} = tabs;
  const showingTool = showingThreadArea && Boolean(active.tool);
  const activeFile = active.file;
  const showingArtifact =
    showingThreadArea &&
    Boolean(active.artifact || active.file || active.command || active.browser);

  // A tab other than the conversation is in front, covering it.
  const showingTab = showingTool || showingArtifact;
  const showingProjectPage =
    Boolean(front) ||
    showingConflicts ||
    showingNewArtifact ||
    showingContextPage ||
    showingChanges;

  const canAttach = ready && !showingProjectPage && !showingTab;
  const hasItems = transcript.items.length > 0;

  const mainKind = ((): MainPageKind => {
    if (showingMemory) return 'memory';
    if (showSettings) return 'settings';
    if (editingProject !== undefined) return 'project';
    if (showingUsage) return 'usage';
    if (hubPage) return 'hub';
    if (showingConflicts) return 'conflicts';
    if (showingNewArtifact) return 'new-artifact';
    if (showingChanges) return 'changes';
    if (showingContextPage) return 'context';
    if (!project) return 'welcome';
    if (session.error && !hasItems) return 'start-error';

    if (
      !hasItems &&
      !session.threadId &&
      placement === 'cloud' &&
      !project.cloud
    )
      return 'cloud-setup';

    return hasItems ? 'transcript' : 'new-thread';
  })();

  const inbox = inboxCounts(inboxItems(automations, workspace, memory.pending));

  const openHub = (next: HubView) =>
    dispatch({type: 'cover', cover: {kind: 'hub', hub: next}});

  // From the Inbox or an automation to one of its runs.
  const openRunThread = (id: string) => {
    // Opening another thread leaves the page on its own. Leaving it first would add the old thread to history between
    // the page and the run, so Back would land there instead of on the page.
    if (id === session?.threadId) dispatch({type: 'uncover', kind: 'hub'});
    void host.openThread(id);
  };

  // Opens on what needs the user, if anything does.
  const openMemory = () => {
    if (!showingMemory)
      setMemoryView(memory.pending.length ? 'pending' : memoryView);
    dispatch({type: 'cover', cover: {kind: 'rail', page: 'memory'}});
  };

  const memoryLabel =
    memoryView === 'pending'
      ? 'Overview'
      : memoryView === 'thread'
        ? 'This thread'
        : (memory.places.find(p => `scope:${p.key}` === memoryView)?.name ??
          'You');

  // Tests and saves a replacement key in place; only once it works is the user's last message sent again.
  const threadModel = settings?.models.find(m => m.id === session.modelId);
  const keyFix = threadModel
    ? {
        provider: threadModel.providerName,
        openSettings: () => {
          setSettingsTab('models');
          openSettings();
        },
        openCloudSettings: () => openSettings('cloud'),
        save: async (apiKey: string) => {
          setSettings(await host.testModelKey(threadModel.id, apiKey));
          const last = transcript.items.findLast(item => item.kind === 'user');

          if (last?.kind === 'user') void send(last.text, []);
        },
      }
    : undefined;

  // For an error that stopped the session, saving a key only fixes the session: there's no failed message to resend.
  const sessionKeyFix = keyFix && {
    ...keyFix,
    save: async (apiKey: string) =>
      setSettings(await host.testModelKey(threadModel!.id, apiKey)),
  };

  const newThread = () => {
    dispatch({type: 'uncover', kind: 'usage'});
    // On the branch or worktree the user is on now: the open thread's checkout, or the draft's.
    if (project) void host.newThread(project.id, placeWorktreeId ?? undefined);
  };

  const openProject = (next: Project | null, tab: ProjectTabId = 'general') =>
    dispatch({
      type: 'cover',
      cover: {kind: 'project', editor: {projectId: next?.id ?? null, tab}},
    });

  const closeProject = () => dispatch({type: 'uncover', kind: 'project'});

  /** Opens the conflicts page for a checkout, going to it first (its latest thread, or a new one) if it isn't in view. */
  const openConflicts = (target: Place) => {
    dispatch({type: 'to-thread'});
    openPage({
      kind: 'conflicts',
      place: placeKey(target.projectId, target.worktreeId),
    });

    if (place && samePlace(place, target)) {
      void conflicts.reload();

      return;
    }

    void openPlace(workspace.threads, target);
  };

  const selectProjectTab = (tab: ProjectTabId) => {
    if (editor)
      dispatch({
        type: 'cover',
        cover: {kind: 'project', editor: {...editor, tab}},
      });
  };

  const editProject = () => project && openProject(project);

  keys.current = {
    // Ctrl+` flips between the conversation and a terminal.
    toggleTerminal: () => {
      if (!showingThreadArea || !local) return;
      if (showingTool) selectTab(null);
      else tabs.showTerminal();
    },
    close: () => {
      if (showingTab) selectTab(null);
      else if (showingNewArtifact) closePage('new-artifact');
      else if (showingChanges) closePage('changes');
      else window.close();
    },
    panel: action => {
      if (!showingThreadArea) return false;

      if (action === 'toggle') setPanelOpen(open => !open);
      // A tab's shortcut closes the panel when that tab is already in front, as in an editor.
      else if (action !== 'search' && panelOpen && panelTab === action)
        setPanelOpen(false);
      else {
        setPanelOpen(true);
        setPanelTab(action === 'search' ? 'files' : action);
        if (action === 'search') setFileSearch(n => n + 1);
      }

      return true;
    },
  };

  /** Runs a command in a new terminal tab of the checkout in view, and brings the tab to the front. */
  const runInTerminal = async (command: string) => {
    if (!place || !local) return;

    try {
      const tab = await local.openTerminalTab(place);
      selectTab(tab.id);
      // The shell starts once its tab is drawn; what's written before then is typed when it does.
      await local.terminalWrite(tab.terminalId, `${command}\r`);
    } catch (err) {
      console.error(err);
    }
  };

  /** Opens a link in a browser tab of the thread, or in the default browser when there's no thread to hold one. */
  const openInBrowserTab = async (url: string) => {
    const id = local ? await browserTabs.open() : null;
    if (!id || !local) return void window.open(url, '_blank');
    selectTab(id);
    await local.browserNavigate(id, url);
  };

  const panelBadges: Partial<Record<PanelTab, PanelBadge>> = {
    changes: changes.length,
    ...(checksStatus && {checks: checksStatus}),
  };

  /**
   * From the sidebar: goes to a checkout (its latest thread, or a new one there) and opens the artefacts page there.
   */
  const openArtifactsAt = async (target: Place) => {
    if (!local) return;
    dispatch({type: 'to-thread'});

    try {
      openPage({kind: 'new-artifact'});
      if (place && samePlace(place, target)) return;
      artifactsAfterSwitch.current = target.projectId;
      await openPlace(workspace.threads, target);
    } catch (err) {
      artifactsAfterSwitch.current = null;
      console.error(err);
    }
  };

  const composer = (docked: boolean) => (
    <Composer
      draftKey={draftKey}
      docked={docked}
      focusOnMount={!session?.threadId}
      skills={skillsView?.skills}
      disabled={!ready}
      running={transcript.running}
      awaiting={awaitingUser(transcript.items)}
      whileRunning={settings?.messageWhileRunning}
      sending={sending}
      restored={restored}
      onRestored={clearRestored}
      attachments={attachments}
      onSend={(text, files) => void send(text, files)}
      // A blank thread has no turn to wait for, so only a real one queues.
      onQueue={
        session.threadId ? (text, files) => void queue(text, files) : undefined
      }
      onStop={stop}
      left={
        <ComposerControls
          settings={settings}
          session={session}
          onSettings={setSettings}
          onAddModel={() => {
            setSettingsTab('models');
            openSettings();
          }}
        />
      }
      above={
        <>
          {/* First, so the commands stack above the queue and changes like the other tabs. */}
          <JobBar items={transcript.items} />
          {cloudProgress && (
            <div className="flex items-center gap-2 px-3 py-1.5 type-small text-muted-ink">
              <SpinnerIcon size={12} />
              {cloudProgress}
            </div>
          )}
          <GitQueueBar
            jobs={where.gitJobs}
            threads={where.gitThreads}
            threadId={session.threadId}
            onAction={(id, action) =>
              void host
                .gitJob(id, action)
                .catch((err: unknown) => console.error(err))
            }
          />
          <QueueBar
            queued={queued}
            running={transcript.running}
            held={where.gitJobs.length > 0}
            onAction={(id, action) => void actOnQueued(id, action)}
          />
          <ChangesBar
            // A commit queued behind one thread's run mustn't go off in another thread.
            key={session.threadId ?? 'new'}
            changes={changes}
            diffs={diffs}
            git={git}
            running={transcript.running}
            onOpen={openChanges}
            onAskAgent={({text, intent}) => void send(text, [], intent)}
            agentCommitAsked={agentCommitAsked}
            onAgentCommitSeen={() => setAgentCommitAsked(false)}
          />
          {contextOpen && session.contextWindow ? (
            <ContextPanel
              contextTokens={transcript.contextTokens}
              contextWindow={session.contextWindow}
              breakdown={transcript.contextBreakdown}
              onNewChat={newThread}
              onShowDetails={() => {
                setContextOpen(false);
                openPage({kind: 'context'});
              }}
            />
          ) : null}
        </>
      }
      right={
        <>
          {session.contextWindow ? (
            <ContextToggle
              contextTokens={transcript.contextTokens}
              contextWindow={session.contextWindow}
              open={contextOpen}
              onToggle={() => setContextOpen(open => !open)}
            />
          ) : null}
        </>
      }
      below={
        project ? (
          <WorkspaceLine
            project={project}
            worktreeId={placeWorktreeId}
            placement={placement}
            // Only a blank thread can still change where it runs.
            placements={session.threadId ? undefined : workspace.placements}
            onPlacement={p => void host.newThread(project.id, undefined, p)}
            onOpenTerminal={
              local && placement === 'local' ? tabs.showTerminal : undefined
            }
          />
        ) : null
      }
    />
  );

  /** Opens the right panel on the file tree, with the folder ("folder-name/rest") shown when given. */
  const showFiles = (dir?: string) => {
    setPanelOpen(true);
    setPanelTab('files');
    if (dir) tabs.revealPath(dir);
  };

  // Leaves overlays and pages so whatever the palette opens is what's in front.
  const toThread = () => dispatch({type: 'to-thread'});

  const paletteCommands = () =>
    appCommands({
      settings,
      modelId: session.modelId,
      threads: workspace?.threads ?? [],
      currentThreadId: session.threadId ?? null,
      projectName: id => workspace?.projects.find(p => p.id === id)?.name,
      projects: workspace?.projects,
      currentProjectId: project?.id ?? null,
      switchProject: id => {
        toThread();
        void host.newThread(id);
      },
      files:
        explorerKey && !cloudThread && placement !== 'cloud'
          ? {
              open: path => {
                toThread();
                setActiveTabId(openProjectFile(path));
              },
              show: dir => {
                toThread();
                showFiles(dir);
              },
            }
          : undefined,
      openChanges:
        session.threadId && changes.length > 0
          ? () => {
              toThread();
              openChanges();
            }
          : undefined,
      toggleTerminal:
        project && local ? () => keys.current.toggleTerminal() : undefined,
      newThread: project
        ? () => {
            toThread();
            newThread();
          }
        : undefined,
      openThread: id => {
        toThread();
        void host.openThread(id);
      },
      toggleSidebar,
      openMemory,
      openSettings,
      selectModel: id => void host.selectModel(id).then(setSettings),
      setEffort: (id, effort) =>
        void host.updateModel(id, {effort}).then(setSettings),
      reportProblem:
        thread && canExport() ? () => openExport(thread.id) : undefined,
      importThread: canExport() ? () => void openImport() : undefined,
    });

  const scrollToFile = (path: string) =>
    document.getElementById(anchor(path))?.scrollIntoView({block: 'start'});

  return (
    // Artifacts show as cards in the transcript and in their own tabs, so the whole shell sees them.
    <ArtifactsContext.Provider value={artifactsContext}>
      <div
        data-sidebar={sidebarOpen ? 'open' : 'hidden'}
        className={cn(
          'group/app flex h-full flex-col',
          sidebarWidth.resizing && 'cursor-col-resize select-none',
        )}
        style={
          {
            '--sidebar-width': `${sidebarWidth.width}px`,
            '--panel-width': `${panelWidth.width}px`,
          } as CSSProperties
        }
      >
        <WindowBar
          sidebarOpen={sidebarOpen}
          onToggleSidebar={toggleSidebar}
          canGoBack={history.canGoBack}
          canGoForward={history.canGoForward}
          onBack={history.back}
          onForward={history.forward}
          onNewThread={project ? newThread : undefined}
          panelOpen={panelOpen && showingThreadArea}
          onTogglePanel={
            showingThreadArea ? () => setPanelOpen(open => !open) : undefined
          }
          panelTabs={
            barPosition === 'top' ? (
              <PanelTabs
                tab={panelTab}
                onTab={setPanelTab}
                badges={panelBadges}
                position={barPosition}
                onPosition={setBarPosition}
              />
            ) : (
              <PanelTitle tab={panelTab} />
            )
          }
        >
          <Titlebar
            settingsTab={showSettings && !showingMemory ? settingsTab : null}
            settingsPage={
              settingsTab === 'models'
                ? settings?.credentials.find(c => c.id === settingsProvider)
                    ?.name
                : undefined
            }
            onSettingsTab={tab => {
              setSettingsProvider(null);
              setSettingsTab(tab);
            }}
            memory={showingMemory ? memoryLabel : null}
            hub={
              hubPage && {
                section: hubPage.page === 'inbox' ? 'inbox' : 'automations',
                page:
                  hubPage.page === 'automation'
                    ? automations?.automations.find(a => a.id === hubPage.id)
                        ?.name
                    : hubPage.page === 'edit'
                      ? hubPage.id
                        ? 'Edit'
                        : 'New automation'
                      : undefined,
                onSection: () => openHub({page: 'automations'}),
              }
            }
            automation={(() => {
              // A run thread comes from its automation, so the path leads back there rather than to the project.
              const a =
                thread?.automationId &&
                automations?.automations.find(
                  x => x.id === thread.automationId,
                );

              return a
                ? {
                    name: a.name,
                    onOpen: () => openHub({page: 'automation', id: a.id}),
                    onAutomations: () => openHub({page: 'automations'}),
                  }
                : null;
            })()}
            projectTab={editingProject ? projectTab : null}
            projectSettings={editingProject ?? undefined}
            project={project}
            tabs={
              place && (
                <TabPath
                  threadId={thread?.id}
                  threadTitle={(() => {
                    // A run is named for its automation, which the path already shows, so it reads as its number.
                    const n =
                      thread?.automationId && automations
                        ? runNumber(
                            automations.runs,
                            thread.automationId,
                            thread.id,
                          )
                        : null;

                    return n ? `Run #${n}` : (thread?.title ?? 'New thread');
                  })()}
                  subpage={
                    showingConflicts
                      ? {
                          label: 'Conflicts',
                          icon: <GitMergeIcon size={14} className="shrink-0" />,
                          close: () => closePage('conflicts'),
                        }
                      : showingNewArtifact
                        ? {
                            label: 'New artefact',
                            icon: <LayersIcon size={14} className="shrink-0" />,
                            close: () => closePage('new-artifact'),
                          }
                        : showingContextPage
                          ? {
                              label: 'Context',
                              icon: (
                                <GaugeIcon size={14} className="shrink-0" />
                              ),
                              close: () => closePage('context'),
                            }
                          : showingChanges
                            ? {
                                label: 'Code Review',
                                icon: (
                                  <FileDiffIcon
                                    size={14}
                                    className="shrink-0"
                                  />
                                ),
                                close: () => closePage('changes'),
                              }
                            : null
                  }
                  conflicts={
                    conflicts.active && !showingConflicts
                      ? {
                          count: conflicts.count,
                          open: () => openConflicts(place),
                        }
                      : null
                  }
                  artifacts={[
                    ...artifactTabs.tabs.flatMap(t => {
                      const a = artifacts.byGroup.get(t.group);
                      if (!a) return [];
                      const v = versionAt(a, t.n);

                      return [{id: t.id, title: v.title, kind: v.kind}];
                    }),
                    ...fileTabs.tabs.map(t => ({
                      id: t.id,
                      title: t.title,
                      kind: 'file' as const,
                    })),
                    ...commandTabs.tabs.map(t => ({
                      id: t.id,
                      title: t.title,
                      kind: 'command' as const,
                    })),
                    ...browserTabs.tabs.map(t => ({
                      id: t.id,
                      title: browserTitle(t),
                      kind: 'browser' as const,
                    })),
                  ]}
                  tabs={toolTabs}
                  activeId={showingTab ? activeTabId : null}
                  onSelect={selectTab}
                  onNewArtifact={() => openPage({kind: 'new-artifact'})}
                  onRename={(id, title) =>
                    void local
                      ?.renameTab(place, id, title)
                      .catch((err: unknown) => console.error(err))
                  }
                  onClose={closeTab}
                />
              )
            }
            showingUsage={showingUsage}
            cost={
              showingThreadArea &&
              session.pricing &&
              transcript.steps.length > 0
                ? totalCost(transcript.steps, session.pricing)
                : undefined
            }
            onShowCost={() => {
              threadContext.selectFromEnd(0);
              openPage({kind: 'context'});
            }}
            onNewThread={newThread}
          />
        </WindowBar>
        {/* Sidebar and page are one card on the floor: rounded on the outside, split only by the sidebar's hairline. Each
        half has the card's edge shadow, clipped off on the side where they meet so the seam doesn't stack three lines. */}
        <div className="flex min-h-0 flex-1 [background:var(--color-floor)]">
          <AppRail
            view={rail ? rail.page : 'chat'}
            // Back to the conversation from any page shown over it.
            onChat={() => dispatch({type: 'leave'})}
            onMemory={openMemory}
            onSettings={() => openSettings()}
          />
          {/* Stays mounted so it can slide; inert keeps the hidden sidebar out of tab order. The shell animates its
          width while the sidebar keeps its own, so content slides out instead of reflowing. */}
          <div
            className={cn(
              'relative mb-2 w-(--sidebar-width) shrink-0 overflow-hidden rounded-l-(--radius-frame) shadow-(--shadow-card-edge) [clip-path:inset(-4px_0_-4px_-4px)] transition-[width] duration-(--duration-sidebar) ease-(--ease-sidebar) group-data-[sidebar=hidden]/app:w-0 group-data-[sidebar=hidden]/app:shadow-none',
              sidebarWidth.resizing && 'transition-none',
            )}
            inert={!sidebarOpen}
          >
            <SidebarResizeHandle
              width={sidebarWidth.width}
              onWidth={sidebarWidth.setWidth}
              onResizing={sidebarWidth.setResizing}
            />
            <Sidebar
              workspace={sidebarWorkspace}
              creatingProject={editingProject === null}
              onNewProject={() => openProject(null)}
              onEditProject={openProject}
              onOpenCloudSettings={() => openSettings('cloud')}
              settingsTab={showSettings && !showingMemory ? settingsTab : null}
              onSettingsTab={tab => {
                setSettingsProvider(null);
                setSettingsTab(tab);
              }}
              memoryNav={
                showingMemory ? (
                  <MemoryNav
                    data={memory}
                    view={memoryView}
                    onView={setMemoryView}
                  />
                ) : null
              }
              onCloseSettings={() => dispatch({type: 'uncover', kind: 'rail'})}
              projectTab={editingProject ? projectTab : null}
              projectName={editingProject?.name ?? ''}
              onProjectTab={selectProjectTab}
              onCloseProject={closeProject}
              usage={
                <UsageCard
                  entries={usage.entries}
                  active={showingUsage}
                  // The card toggles: open the page, or fold it back to where the user was.
                  onOpen={() =>
                    dispatch(
                      showingUsage
                        ? {type: 'uncover', kind: 'usage'}
                        : {type: 'cover', cover: {kind: 'usage'}},
                    )
                  }
                />
              }
              hubNav={
                <HubNav
                  page={
                    hubPage?.page === 'inbox'
                      ? 'inbox'
                      : hubPage ||
                          // An automation's run thread belongs under Automations.
                          (thread?.automationId &&
                            !showingUsage &&
                            !showSettings &&
                            editingProject === undefined)
                        ? 'automations'
                        : null
                  }
                  unread={inbox.unread}
                  waiting={inbox.waiting}
                  onInbox={() => openHub({page: 'inbox'})}
                  onAutomations={() => openHub({page: 'automations'})}
                />
              }
              onOpenThread={() => {
                dispatch({type: 'uncover', kind: 'usage'});
                dispatch({type: 'uncover', kind: 'hub'});
              }}
              onOpenConflicts={openConflicts}
              onOpenTerminal={
                local ? target => void openArtifactsAt(target) : undefined
              }
              changesView={
                // The files are in the right panel; the guide's steps or the review's findings take the sidebar.
                showingChanges && reviewMode === 'guide' && reviewState.guide
                  ? {
                      files: (
                        <GuideNav
                          review={reviewState}
                          changes={changes}
                          diffs={diffs}
                          onSelect={scrollToFile}
                        />
                      ),
                      onClose: () => closePage('changes'),
                    }
                  : showingChanges &&
                      reviewMode === 'review' &&
                      reviewState.findings
                    ? {
                        files: (
                          <ReviewNav
                            review={reviewState}
                            paths={changes.map(c => c.path)}
                            onSelect={scrollToFile}
                          />
                        ),
                        onClose: () => closePage('changes'),
                      }
                    : null
              }
              contextView={
                showingContextPage
                  ? {
                      turns: threadContext.turns.map((t, i, all) => ({
                        text: threadContext.context?.messages[t.user]
                          ? textOf(threadContext.context.messages[t.user]!)
                          : '',
                        window: windowAt(
                          threadContext.context,
                          i +
                            (threadContext.context?.usage.length ?? 0) -
                            all.length,
                        ),
                        observations: observationsAt(
                          threadContext.context,
                          t.user,
                          all[i + 1]?.user ??
                            threadContext.context?.messages.length ??
                            0,
                        ),
                      })),
                      selected: threadContext.selected,
                      onSelect: threadContext.setSelected,
                      onClose: () => closePage('context'),
                    }
                  : null
              }
            />
            {/* An artifact's tab puts its versions and controls here, over the sidebar. */}
            <div
              ref={setArtifactSidebarHost}
              className="absolute inset-0 z-10 empty:hidden"
            />
          </div>

          {/* The background shorthand also overrides the paper layers the mailchimp theme gives [data-chrome]. With the
          sidebar hidden the page is the whole card, so its left corners round too. */}
          <div
            data-chrome="main"
            className="relative mr-2 mb-2 flex min-w-0 flex-1 overflow-hidden rounded-r-(--radius-frame) shadow-(--shadow-card-edge) [clip-path:inset(-4px_-4px_-4px_0)] transition-[border-radius] duration-(--duration-sidebar) ease-(--ease-sidebar) [background:var(--color-surface)] group-data-[sidebar=hidden]/app:rounded-l-(--radius-frame) group-data-[sidebar=hidden]/app:[clip-path:none]"
            {...(canAttach ? drop.handlers : {})}
          >
            {canAttach && drop.dragging && (
              <div className="pointer-events-none absolute inset-0 z-50 flex animate-in items-center justify-center bg-surface-soft/50 duration-150 fade-in-0 supports-backdrop-filter:backdrop-blur-[1.5px]">
                <div className="flex animate-in items-center gap-2 rounded-full bg-surface py-2 pr-4 pl-3 type-small text-ink shadow-(--shadow-md) ring-1 ring-hairline duration-200 ease-out zoom-in-95 slide-in-from-bottom-1">
                  <PaperclipIcon size={14} className="text-muted-ink" />
                  Drop to attach
                </div>
              </div>
            )}

            <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
              {/* The conversation stays laid out under a tool tab, so it comes back exactly where it was. */}
              <div
                className={cn(
                  'flex min-h-0 flex-1 flex-col',
                  showingTab && 'invisible',
                )}
                inert={showingTab}
              >
                <div className="relative flex min-h-0 flex-1 flex-col">
                  <div
                    ref={setBackdropHost}
                    aria-hidden
                    className="pointer-events-none absolute inset-0"
                  />
                  <BackdropHostContext.Provider value={backdropHost}>
                    <main
                      ref={pageRef}
                      style={pageFade}
                      className="min-h-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
                    >
                      <MainPage
                        kind={mainKind}
                        workspace={workspace}
                        settings={settings}
                        setSettings={setSettings}
                        session={session}
                        project={project}
                        thread={thread}
                        editingProject={editingProject}
                        projectTab={projectTab}
                        settingsTab={settingsTab}
                        settingsProvider={settingsProvider}
                        onSettingsProvider={setSettingsProvider}
                        memory={memory}
                        memoryView={memoryView}
                        onMemoryView={setMemoryView}
                        usage={usage}
                        automations={automations}
                        hub={hubPage}
                        mcpIcons={mcpIcons}
                        place={where}
                        tabs={tabs}
                        artifacts={artifacts}
                        review={{
                          diffs,
                          changes: pageChanges,
                          state: reviewState,
                          git,
                          mode: reviewMode,
                          onMode: setReviewMode,
                        }}
                        threadContext={threadContext}
                        running={transcript.running}
                        transcriptStore={transcriptStore}
                        hasItems={hasItems}
                        keyFix={keyFix}
                        sessionKeyFix={sessionKeyFix}
                        composer={mainKind === 'new-thread' && composer(true)}
                        local={Boolean(local)}
                        send={send}
                        answer={answer}
                        fork={fork}
                        nav={{
                          openHub,
                          openRunThread,
                          openMemory,
                          openSettings,
                          openProject,
                          closeProject,
                          editProject,
                          uncover: kind => dispatch({type: 'uncover', kind}),
                          openPage,
                          closePage,
                          showFiles: () => showFiles(),
                          showTab: setActiveTabId,
                          onAgentCommitAsked: () => setAgentCommitAsked(true),
                        }}
                      />
                    </main>
                  </BackdropHostContext.Provider>

                  {tabs.peekBrowser &&
                    !showingProjectPage &&
                    project &&
                    hasItems && (
                      // Lined up with the composer's right edge, just above it.
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden [scrollbar-gutter:stable]">
                        <div className="mx-auto flex w-full max-w-(--content-width) justify-end px-6 pt-4 pb-2">
                          <BrowserPeek
                            tab={tabs.peekBrowser}
                            onOpen={() => selectTab(tabs.peekBrowser!.id)}
                          />
                        </div>
                      </div>
                    )}
                </div>

                {!showingProjectPage &&
                  project &&
                  session.error &&
                  hasItems && (
                    <ComposerDock>
                      {session.errorSource === 'settings' &&
                      isAuthError(session.error) ? (
                        <KeyFixContext.Provider value={sessionKeyFix}>
                          <KeyErrorCard
                            text={session.error}
                            offer
                            resends={false}
                          />
                        </KeyFixContext.Provider>
                      ) : (
                        <Alert variant="destructive">
                          <CircleAlertIcon />
                          <AlertDescription>{session.error}</AlertDescription>
                        </Alert>
                      )}
                    </ComposerDock>
                  )}

                {!showingProjectPage &&
                  project &&
                  !session.error &&
                  hasItems &&
                  composer(true)}
              </div>

              {project && place && toolTabs.length > 0 && (
                <ToolView
                  tabs={toolTabs}
                  activeId={active.tool?.id ?? null}
                  className={cn('absolute inset-0', !showingTool && 'hidden')}
                  onRestart={id =>
                    void local
                      ?.restartTab(place, id)
                      .catch((err: unknown) => console.error(err))
                  }
                />
              )}

              {/* Every open artifact stays mounted, like tool tabs, so its page keeps its state between visits. */}
              {artifactTabs.tabs.length +
                fileTabs.tabs.length +
                commandTabs.tabs.length +
                browserTabs.tabs.length >
                0 && (
                <div
                  className={cn(
                    'absolute inset-0 overflow-hidden',
                    !showingArtifact && 'hidden',
                  )}
                >
                  {artifactTabs.tabs.map(t => {
                    const a = artifacts.byGroup.get(t.group);
                    const isActive = showingArtifact && t.id === activeTabId;

                    return (
                      a && (
                        <div
                          key={t.id}
                          className={cn(
                            'absolute inset-0',
                            !isActive && 'hidden',
                          )}
                        >
                          <ArtifactView
                            artifact={a}
                            at={t}
                            active={isActive}
                            sidebarHost={
                              sidebarOpen ? artifactSidebarHost : null
                            }
                            onMove={openArtifactTab}
                            onBack={() => selectTab(null)}
                            onClose={() => closeTab(t.id)}
                          />
                        </div>
                      )
                    );
                  })}
                  {fileTabs.tabs.map(t => {
                    const isActive = showingArtifact && t.id === activeTabId;

                    return (
                      <div
                        key={t.id}
                        className={cn(
                          'absolute inset-0',
                          !isActive && 'hidden',
                        )}
                      >
                        <FileView
                          tab={t}
                          at={gitAt}
                          version={git.version + git.indexVersion}
                          active={isActive}
                          viewed={viewed.has(t.path)}
                          onToggleViewed={
                            typeof gitAt === 'string'
                              ? () => reviewState.toggleViewed(t.path)
                              : undefined
                          }
                          onBack={() => selectTab(null)}
                          onClose={() => closeTab(t.id)}
                        />
                      </div>
                    );
                  })}
                  {commandTabs.tabs.map(t => {
                    const isActive = showingArtifact && t.id === activeTabId;

                    return (
                      <div
                        key={t.id}
                        className={cn(
                          'absolute inset-0',
                          !isActive && 'hidden',
                        )}
                      >
                        <CommandView
                          tab={t}
                          call={tabs.commandCalls.get(t.callId)}
                          active={isActive}
                          onBack={() => selectTab(null)}
                          onClose={() => closeTab(t.id)}
                        />
                      </div>
                    );
                  })}
                  {browserTabs.tabs.map(t => {
                    const isActive = showingArtifact && t.id === activeTabId;

                    return (
                      <div
                        key={t.id}
                        className={cn(
                          'absolute inset-0',
                          !isActive && 'hidden',
                        )}
                      >
                        <BrowserView
                          tab={t}
                          active={isActive}
                          aside={
                            tabs.browserAsk &&
                            !(
                              tabs.browserAsk.kind === 'done' &&
                              tabs.browserAsk.id === hiddenAsk
                            ) && (
                              <AgentPanel
                                ask={tabs.browserAsk}
                                onAnswer={answer}
                                onOpenChat={() => selectTab(null)}
                                onDismiss={() =>
                                  tabs.browserAsk?.kind === 'done' &&
                                  setHiddenAsk(tabs.browserAsk.id)
                                }
                              />
                            )
                          }
                          onBack={() => selectTab(null)}
                          // Opened from the peek while the agent still works there, X folds it back into the
                          // peek rather than closing the page out from under the agent.
                          onClose={() =>
                            t.id === tabs.peekBrowser?.id
                              ? selectTab(null)
                              : closeTab(t.id)
                          }
                        />
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            {panelOpen && showingThreadArea && (
              <RightPanel
                tab={panelTab}
                size={panelWidth}
                tabs={
                  barPosition === 'side' && (
                    <PanelTabs
                      tab={panelTab}
                      onTab={setPanelTab}
                      badges={panelBadges}
                      position={barPosition}
                      onPosition={setBarPosition}
                    />
                  )
                }
                panels={{
                  files: cloudHere ? (
                    <p className="px-4 py-2 type-small text-muted-ink">
                      A cloud thread's files aren't on this machine.
                    </p>
                  ) : (
                    // Keyed by thread, so each thread's tree starts at its own project.
                    <ProjectTree
                      key={explorerKey}
                      active={panelTab === 'files'}
                      reveal={
                        tabs.reveal?.key === explorerKey ? tabs.reveal : null
                      }
                      selected={
                        showingArtifact && activeFile ? activeFile.path : null
                      }
                      onSelect={path => setActiveTabId(openFileTab(path))}
                      search={fileSearch}
                    />
                  ),
                  agents: (
                    <AgentSessionsPanel
                      place={place}
                      active={panelTab === 'agents'}
                      onRun={
                        local && !cloudHere
                          ? command => void runInTerminal(command)
                          : undefined
                      }
                    />
                  ),
                  changes: (
                    <SourceControl
                      at={gitAt}
                      place={cloudHere ? undefined : (place ?? undefined)}
                      changes={changes}
                      diffs={diffs}
                      statuses={statuses}
                      comments={review}
                      viewed={viewed}
                      git={git}
                      cloud={cloudHere}
                      worktrees={project?.worktrees ?? []}
                      hasPr={hasPr}
                      onOpenFile={(path, stage, base) =>
                        setActiveTabId(openFileTab(path, stage, base))
                      }
                      onViewAll={() => openPage({kind: 'changes', all: true})}
                      onCreatePr={() => setPanelTab('checks')}
                    />
                  ),
                  checks: (
                    <ChecksPanel
                      place={place}
                      active={panelTab === 'checks'}
                      onStatus={setChecksStatus}
                      onHasPr={setHasPr}
                    />
                  ),
                  ports: (
                    <PortsPanel
                      place={cloudHere ? null : place}
                      active={panelTab === 'ports'}
                      onOpenUrl={url => void openInBrowserTab(url)}
                    />
                  ),
                }}
              />
            )}
          </div>
        </div>
      </div>
      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        commands={paletteCommands}
      />
      <QuickOpen
        open={quickOpen && canQuickOpen}
        onOpenChange={setQuickOpen}
        recent={fileTabs.tabs.map(t => t.path)}
        projects={workspace.projects}
        currentProjectId={project?.id ?? null}
        onSwitchProject={id => {
          toThread();
          void host.newThread(id);
        }}
        onOpen={path => {
          toThread();
          setActiveTabId(openProjectFile(path));
        }}
      />
      <ExportDialog />
      <ImportDialog
        projects={workspace.projects}
        activeProjectId={workspace.activeProjectId}
        settings={settings}
      />
    </ArtifactsContext.Provider>
  );
}
