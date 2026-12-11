import type {MessageIntent} from '@n8n-loop/protocol';
import {projectBoardStages} from '@n8n-loop/protocol/host-api/board';
import type {Bot} from '@n8n-loop/protocol/host-api/bots';
import type {Checkout} from '@n8n-loop/protocol/host-api/inputs';
import type {
  ChangeStage,
  Project,
  ThreadSummary,
} from '@n8n-loop/protocol/host-api/types';
import {
  CircleAlertIcon,
  FileDiffIcon,
  GaugeIcon,
  GitMergeIcon,
  LaptopIcon,
  LayersIcon,
} from 'lucide-react';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import type {CSSProperties, ReactNode} from 'react';

import {PaperclipIcon} from '@/components/icons';
import {Alert, AlertDescription} from '@/components/ui/alert';
import {UnexpectedSignOutDialog} from '@/components/unexpected-sign-out-dialog';
import {AgentSessionsPanel} from '@/features/agent-sessions/agent-sessions-panel';
import {
  type ArtifactFix,
  ArtifactsContext,
  type ArtifactsContextValue,
  collectArtifacts,
  shapesArtifacts,
  ProjectTree,
  startNewFile,
  useCreatedPaths,
  useDirtyPaths,
} from '@/features/artifacts';
import {
  botPeers,
  BotRequestsScope,
  BotsNav,
  confirmDeleteBot,
  FoldersPanel,
  lastBot,
  RequestsLine,
  RequestsPanel,
  rememberBot,
  runRoutineNow,
  useBotProjectIds,
  useBots,
} from '@/features/bots';
import {BrowserPeek} from '@/features/browser/browser-peek';
import {
  anchor,
  ChangesBar,
  fileChanges,
  isDotfilePath,
  touchesFiles,
  fileStatus,
  GuideNav,
  type ReviewMode,
  SourceControl,
  useFileDiffs,
  useGitState,
  useIndex,
  useReview,
  withOtherFiles,
} from '@/features/changes';
import {appCommands} from '@/features/command-palette/app-commands';
import {CommandPalette} from '@/features/command-palette/command-palette';
import {QuickOpen} from '@/features/command-palette/quick-open';
import {quickOpenPlaces} from '@/features/command-palette/quick-open-logic';
import {
  commentsMessage,
  CommentsTray,
  pendingCount,
  QuoteCapture,
  ThreadCommentsContext,
} from '@/features/comments';
import {
  BtwCard,
  CloudProgressBar,
  Composer,
  ComposerControls,
  ComposerDock,
  GitQueueBar,
  QueueBar,
  useAttachments,
  useBtw,
  useFileDrop,
  WorkspaceLine,
} from '@/features/composer';
import {keptDrafts} from '@/features/composer/kept-drafts';
import {
  ContextPanel,
  ContextToggle,
  textOf,
  useThreadContext,
  observationsAt,
  windowAt,
} from '@/features/context-meter';
import {useFeatureFlag} from '@/features/feature-flags';
import {useFindShortcut} from '@/features/find/use-find-shortcut';
import {WebFindBar} from '@/features/find/web-find-bar';
import {BackdropHostContext} from '@/features/home';
import {type HubView, isBotsPage} from '@/features/hub';
import {OpenMcpSettingsContext, useMcpIcons} from '@/features/mcp';
import {MemoryNav, type MemoryView, useMemory} from '@/features/memory';
import {
  EMPTY_DIRECTORY,
  type MentionDirectory,
  MentionDirectoryContext,
  useMentionApps,
} from '@/features/mentions';
import {MobileShell} from '@/features/mobile/mobile-shell';
import {Onboarding} from '@/features/onboarding';
import {PortsPanel} from '@/features/ports/ports-panel';
import type {ProjectTabId} from '@/features/projects';
import {ScriptsPanel} from '@/features/scripts/scripts-panel';
import {
  SETTINGS_TABS,
  type SettingsTabId,
  useSettingsTabs,
} from '@/features/settings';
import {tabToOpen} from '@/features/settings/shown-tabs';
import {
  cachedWorktreeStatus,
  sideNeed,
  canNewWorktree,
  requestNewWorktree,
  Sidebar,
  SidebarResizeHandle,
  useSidebarOpen,
  useSidebarSection,
  useSidebarWidth,
} from '@/features/sidebar';
import {useSkills} from '@/features/skills';
import {
  ArchivedThreadBar,
  type StripPage,
  TabPath,
  TabStrip,
} from '@/features/tabs';
import {useTerminalCwds} from '@/features/terminal/terminal-osc';
import {
  canExport,
  ExportDialog,
  ImportDialog,
  openExport,
  openImport,
} from '@/features/thread-bundle';
import {awaitingUser, BotPeersContext, JobBar} from '@/features/transcript';
import {KeyErrorCard} from '@/features/transcript/key-error-card';
import {KeyFixContext} from '@/features/transcript/key-fix';
import {isAuthError} from '@/features/transcript/transcript-reducer';
import {WorktreeErrorCard} from '@/features/transcript/worktree-error-card';
import {UsageCard, useUsage} from '@/features/usage';
import {archiveThreads, useArchiveWorkspace} from '@/lib/archive';
import {threadCost} from '@/lib/cost';
import {
  host,
  local as localApi,
  NEW_THREAD_EVENT,
  OPEN_BOARD_EVENT,
  OPEN_OVERVIEW_EVENT,
  terminals,
} from '@/lib/host';
import {showNotice} from '@/lib/notify';
import {
  newThreadKey,
  type Place,
  placeKey,
  returnToPlace,
  samePlace,
} from '@/lib/places';
import {telemetry} from '@/lib/telemetry';
import {useIsMobile} from '@/lib/use-is-mobile';
import {cn} from '@/lib/utils';

import {AppLoading} from './app-loading';
import {AppRail, type RailView} from './app-rail';
import {buildStripItems} from './build-strip-items';
import {MainPage, type MainPageKind} from './main-page';
import type {PanelShortcut} from './panel-shortcut';
import {
  BAR_POSITIONS,
  type BarPosition,
  BOT_PANEL_TABS,
  type BotPanelTab,
  PANEL_TABS,
  type PanelTab,
  resolvePanelTab,
  usePanelWidth,
  visiblePanelTabs,
} from './panel-state';
import {useRecentStops} from './recent-stops';
import {
  BotPanelTabs,
  PanelAside,
  PanelTabs,
  PanelTitle,
  RightPanel,
} from './right-panel';
import {ThreadTabDeck} from './thread-tab-deck';
import {Titlebar} from './titlebar';
import {useAppShortcuts} from './use-app-shortcuts';
import {useAppState} from './use-app-state';
import {useCheckoutGit} from './use-checkout-git';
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

const EMPTY_WORKTREES: {id: string; name: string}[] = [];

export function App() {
  // Terminals and tabs need a host on this machine; without one their buttons are hidden.
  const local = localApi();
  const isMobile = useIsMobile();
  const terminalCwds = useTerminalCwds();
  const [mobileToolsOpen, setMobileToolsOpen] = useState(false);

  // Where the user is: the thread's page, the pages over it and the tab in front. It survives a refresh, and so do
  // the settings tab, provider page and memory view below, which say where in those pages.
  const [view, dispatch] = useView();
  const rail = coverOf(view, 'rail');
  const showSettings = Boolean(rail);
  const showingMemory = rail?.page === 'memory';
  const showUsage = Boolean(coverOf(view, 'usage'));
  const editor = coverOf(view, 'project')?.editor;
  const activeTabId = view.tab;
  // The thread's open pages: the one in front, and code review kept open under another.
  const pageOf = <K extends ThreadPage['kind']>(kind: K) =>
    [view.page, view.under].find(
      (p): p is Extract<ThreadPage, {kind: K}> => p?.kind === kind,
    );

  /** A page of the thread is in front of the conversation (it can still sit behind a tab). */
  const pageInFront = (kind: ThreadPage['kind']) =>
    view.page.kind === kind && !view.behind;

  const showChanges = Boolean(pageOf('changes'));
  const showContext = Boolean(pageOf('context'));

  const setActiveTabId = useCallback(
    (tab: string | null) => dispatch({type: 'tab', tab}),
    [dispatch],
  );

  const openPage = useCallback(
    (page: ThreadPage) => dispatch({type: 'open-page', page}),
    [dispatch],
  );

  const closePage = (kind: ThreadPage['kind']) =>
    dispatch({type: 'close-page', kind});

  // First-run setup covers the app until it's finished or skipped; shown while no model has a key.
  const [onboarding, setOnboarding] = useState(false);

  const [storedSettingsTab, setSettingsTab] = useStoredState<SettingsTabId>(
    'rokura.settingsTab',
    'models',
    oneOf(SETTINGS_TABS.map(t => t.id)),
  );

  const boardOn = useFeatureFlag('board');
  // A tab whose feature flag is off (e.g. Cloud, opened from an old error) shows Feature flags, where it's turned on.
  const settingsTab = tabToOpen<SettingsTabId>(
    storedSettingsTab,
    useSettingsTabs(),
    'flags',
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
  // The thread an agent commit was asked for in from the review page, for its changes bar to show once it's back.
  const [agentCommitAsked, setAgentCommitAsked] = useState<string | null>(null);
  const [pageRef, pageFade, pageEl] = useScrollFade<HTMLElement>();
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
  // The tab each thread had in front, so coming back to a thread shows it again.
  const lastTab = useRef(new Map<string, string>());
  // The threads with code review open, and how it was left: it stays open until it's closed, committed or sent.
  const openReviews = useRef(
    new Map<string, {behind: boolean; mode: ReviewMode}>(),
  );

  const [isSidebarOpen, toggleSidebarIn] = useSidebarOpen();
  const sidebarWidth = useSidebarWidth();
  // The editor-style panel on the page's right: the project's files, agent sessions, source control, checks and ports.
  const [panelOpen, setPanelOpen] = useStoredState(
    'rokura.panel',
    false,
    isBoolean,
  );

  const [panelTab, setPanelTab] = useStoredState<PanelTab>(
    'rokura.panel.tab',
    'changes',
    oneOf(PANEL_TABS),
  );

  const panelWidth = usePanelWidth();
  const [barPosition, setBarPosition] = useStoredState<BarPosition>(
    'rokura.panel.bar',
    'top',
    oneOf(BAR_POSITIONS),
  );

  // Bumped by Cmd+Shift+F, so the file tree opens its search.
  const [fileSearch, setFileSearch] = useState(0);
  // In a bot's conversation the right panel holds the requests it handed other bots, opened apart from the files panel.
  const [requestsOpen, setRequestsOpen] = useStoredState(
    'rokura.bot.requests',
    false,
    isBoolean,
  );

  // Beside the requests, the folders the bot works in.
  const [botPanelTab, setBotPanelTab] = useStoredState<BotPanelTab>(
    'rokura.bot.panel.tab',
    'requests',
    oneOf(BOT_PANEL_TABS),
  );

  // Code review lists its files in the right panel, so opening it opens the panel on them. Leaving it puts the panel
  // back the way the user had it.
  const panelBeforeReview = useRef<{open: boolean; tab: PanelTab} | null>(null);

  const showPanelForReview = () => {
    panelBeforeReview.current ??= {open: panelOpen, tab: panelTab};
    setPanelOpen(true);
    setPanelTab('changes');
  };

  useEffect(() => {
    const before = panelBeforeReview.current;
    if (showChanges || !before) return;
    panelBeforeReview.current = null;
    setPanelOpen(before.open);
    setPanelTab(before.tab);
  }, [showChanges, setPanelOpen, setPanelTab]);

  const openChanges = () => {
    openPage({kind: 'changes'});
    showPanelForReview();
  };

  const {
    settings,
    setSettings,
    workspace,
    session,
    loadError,
    retryLoad,
    skipLoad,
    opening,
    transcript,
    transcriptStore,
    queued,
    botQueueState,
    sending,
    restored,
    clearRestored,
    draft,
    send: sendMessage,
    queue,
    actOnQueued,
    setBotQueuePaused,
    setThreadComposing,
    answer,
    stop,
    fork,
  } = useAppState({
    onSettingsLoaded: s => {
      if (s.models.every(m => m.keySource === 'missing')) setOnboarding(true);
    },
    onSessionShown: (info, navigated, replaced) => {
      // A session refresh (settings, a running turn) stays on this page. Opening another thread leaves it, except
      // that archiving or deleting the open thread from a list (the project page, Bots) keeps that list in view.
      if (!navigated) return;
      const kept = info.threadId
        ? openReviews.current.get(info.threadId)
        : undefined;

      dispatch({
        type: 'thread-shown',
        keepCovers: replaced,
        tab: info.threadId ? lastTab.current.get(info.threadId) : null,
        ...(kept && {page: {kind: 'changes'}, behind: kept.behind}),
      });

      setContextOpen(false);
      setReviewMode(kept?.mode ?? 'files');
      if (kept) showPanelForReview();

      if (
        artifactsAfterSwitch.current &&
        artifactsAfterSwitch.current === info.projectId
      ) {
        artifactsAfterSwitch.current = null;
        dispatch({type: 'open-page', page: {kind: 'new-artifact'}});
      }
    },
  });

  useArchiveWorkspace(workspace);

  // A message sent from a new thread's page starts a thread, which takes what was open on that page (files,
  // terminals): the page's key and when it was sent, so only a thread started then takes them.
  const startedFrom = useRef<{key: string; at: number} | null>(null);
  const where = usePlace(workspace, session, transcript.running);
  const {worktreeId: placeWorktreeId, placement, cloudThread} = where;
  // What the rail picked for the project column: Home, or a project.
  const botsView = useBots();
  const allBotPeers = useMemo(() => botPeers(botsView), [botsView]);
  const botProjectIds = useBotProjectIds(botsView);
  const draftPlace = useMemo(
    () =>
      session?.projectId && !session.threadId
        ? {projectId: session.projectId, worktreeId: placeWorktreeId, placement}
        : null,
    [session?.projectId, session?.threadId, placeWorktreeId, placement],
  );

  const column = useSidebarSection(workspace, botProjectIds, draftPlace);

  /** A new thread's page, one per place, so what's typed or opened in one worktree's page stays there. */
  const blankKey = session?.projectId
    ? newThreadKey(session.projectId, placeWorktreeId, placement)
    : null;

  const send: typeof sendMessage = useCallback(
    (...args) => {
      if (blankKey && !session?.threadId)
        startedFrom.current = {key: blankKey, at: Date.now()};

      return sendMessage(...args);
    },
    [session, blankKey, sendMessage],
  );

  /** Sends a prompt to the agent, or always queues it behind the running turn (never steering or interrupting). */
  const askAgent = useCallback(
    (text: string, intent?: MessageIntent) => {
      if ((transcript.running || sending) && session?.threadId)
        return queue(text, [], intent, 'queue');

      return send(text, [], intent, session?.threadId);
    },
    [transcript.running, sending, session?.threadId, queue, send],
  );

  // Each thread keeps its own unsent text and files; a blank thread keeps one per place.
  const draftKey = session?.threadId ?? blankKey ?? 'new:';

  const attachments = useAttachments(draftKey);
  const drop = useFileDrop(attachments.add);
  const mcpIcons = useMcpIcons();
  // What `@` can name in the composer, and what the chips in sent messages draw with.
  const mentionApps = useMentionApps();
  const mentionDirectory = useMemo(
    (): MentionDirectory =>
      workspace
        ? {
            bots: botsView?.bots ?? [],
            projects: workspace.projects,
            threads: workspace.threads,
            apps: mentionApps,
          }
        : EMPTY_DIRECTORY,
    [workspace, botsView?.bots, mentionApps],
  );

  // The skills the open thread's agent sees: in a worktree, the project's skills folders are the worktree's copies.
  const {view: skillsView} = useSkills(
    session?.projectId ?? null,
    placeWorktreeId,
  );

  const usage = useUsage(workspace);
  const memoryProjects = useMemo(
    () => workspace?.projects ?? [],
    [workspace?.projects],
  );

  const memory = useMemory({
    projects: memoryProjects,
    projectId: session?.projectId ?? null,
    threadId: session?.threadId ?? null,
    active: showingMemory,
  });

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
          await queue(text, [], undefined, 'queue');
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

  // The right panel's file tree and the file tabs it opens are keyed by thread, or by place on a new thread's page,
  // so files can be browsed before the first message.
  const explorerKey = threadId ?? blankKey;
  const conflicts = where.conflicts;
  const projectId = session?.projectId ?? null;
  const currentProject = workspace?.projects.find(p => p.id === projectId);
  const place: Place | null = currentProject ? where.place : null;

  // Nothing on this computer (files, terminals, ports) belongs to a thread or checkout in the cloud.
  const cloudHere = cloudThread || placement === 'cloud';
  // A synced desktop thread viewed on a cloud-only host is read-only (no sandbox, no edits, no sends).
  const readOnlyLocal =
    where.localOnCloud && !(projectId && botProjectIds.has(projectId));

  // Terminals for this checkout: on the cloud machine from any app, on this computer only in the desktop app.
  const shells = readOnlyLocal ? null : terminals(placement);

  // The path and quick-open switcher name the main checkout's branch, on this computer or the cloud machine;
  // also read when a worktree is open (when the project has local worktrees) so ⌘P knows the main checkout's branch name.
  // Before Cloud has a machine the host answers with the branch it will check out, without starting one.
  const hasLocalWorktrees =
    currentProject?.worktrees.some(w => (w.placement ?? 'local') === 'local') ??
    false;

  const checkoutGit = useCheckoutGit(
    currentProject?.id ?? null,
    placement,
    !readOnlyLocal &&
      !!currentProject &&
      (placeWorktreeId === null ||
        (placement === 'local' && hasLocalWorktrees)),
    `${currentProject?.worktrees.map(w => w.id).join()}|${transcript.running}`,
  );

  // Source Control and Ports only appear in workspaces that have git.
  // While a project's git status is still loading (`checkoutGit === null`), keep git tabs mounted so switching
  // projects doesn't unmount and remount Source Control.
  const workspaceGitKnown =
    placeWorktreeId !== null ||
    placement === 'cloud' ||
    (currentProject?.worktrees.length ?? 0) > 0 ||
    !currentProject ||
    checkoutGit !== null;

  const workspaceHasGit =
    placeWorktreeId !== null ||
    placement === 'cloud' ||
    (currentProject?.worktrees.length ?? 0) > 0 ||
    (!!currentProject && checkoutGit?.git !== false);

  const shownPanelTabs = visiblePanelTabs(workspaceHasGit);
  const activePanelTab = resolvePanelTab(panelTab, shownPanelTabs);

  // Kept as the user moves between tabs, for onSessionShown above.
  useEffect(() => {
    if (!threadId) return;
    if (activeTabId) lastTab.current.set(threadId, activeTabId);
    else lastTab.current.delete(threadId);
  }, [threadId, activeTabId]);

  const reviewBehind = !pageInFront('changes');
  useEffect(() => {
    if (!threadId) return;
    if (showChanges)
      openReviews.current.set(threadId, {
        behind: reviewBehind,
        mode: reviewMode,
      });
    else openReviews.current.delete(threadId);
  }, [threadId, showChanges, reviewBehind, reviewMode]);

  // The strip's stop in front (as `stops` below names them): a tab, a page, or the chat. Closing it goes back to the
  // one it was switched to from, as in a browser.
  const recentStops = useRecentStops(
    explorerKey,
    view.tab ??
      (view.page.kind !== 'conversation' && !view.behind
        ? `page:${view.page.kind}`
        : 'chat'),
  );

  const tabs = useThreadTabs({
    threadId,
    explorerKey,
    place,
    projectId,
    worktreeId: placeWorktreeId,
    artifacts,
    items: transcript.items,
    running: transcript.running,
    activeTabId,
    setActiveTabId,
  });

  const {
    artifactTabs,
    fileTabs,
    commandTabs,
    browserTabs,
    selectTab,
    closeTab,
    openProjectFile,
  } = tabs;

  const openArtifactTab = artifactTabs.open;

  // The thread a new thread's page started takes what was open there; any other thread shown leaves it be.
  const adoptTabs = tabs.adopt;
  useEffect(() => {
    const started = startedFrom.current;
    if (!started || !threadId) return;
    startedFrom.current = null;
    // Its message went out: the page is no longer a draft.
    keptDrafts.drop(started.key);
    const thread = workspace?.threads.find(t => t.id === threadId);
    if (
      thread &&
      started.key ===
        newThreadKey(
          thread.projectId,
          thread.worktreeId ?? null,
          thread.placement ?? 'local',
        ) &&
      thread.createdAt >= started.at - 1000
    )
      adoptTabs(started.key, threadId);
    // Once per thread shown; the tabs are read as they are then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [threadId]);

  const openFileTab = fileTabs.open;
  const openCommandTab = commandTabs.open;
  const revealPath = tabs.revealPath;

  const artifactsContext = useMemo(
    (): ArtifactsContextValue => ({
      threadId,
      artifacts,
      onDraft: draft,
      fix: artifactFix,
      open: at => setActiveTabId(openArtifactTab(at)),
      // A project file opens shown in the file tree; a cloud thread has no tree, so its tab names the path as given. A
      // folder's tab says it's a folder and where its files are, and the right panel opens on the tree with it open.
      openFile: threadId
        ? path => {
            if (cloudThread) {
              setActiveTabId(openFileTab(path));

              return;
            }

            void host.findFile(path).then(
              found => {
                if (found?.dir) {
                  const dir = `${found.folder}/${found.relative}`;
                  setPanelOpen(true);
                  setPanelTab('files');
                  revealPath(dir, true);
                  setActiveTabId(openFileTab(dir));

                  return;
                }

                setActiveTabId(
                  found
                    ? openProjectFile(`${found.folder}/${found.relative}`)
                    : openFileTab(path),
                );
              },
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
      revealPath,
      setPanelOpen,
      setPanelTab,
      cloudThread,
      setActiveTabId,
    ],
  );

  const allChanges = useItemsDerived(
    transcript.items,
    touchesFiles,
    fileChanges,
  );

  // Open files check whether they changed under them each time the agent edits a file, and when a turn ends (a
  // command may have changed one too).
  const fileEdits = useItemsDerived(
    transcript.items,
    touchesFiles,
    e => e.length,
  );

  const filePulse = fileEdits * 2 + (transcript.running ? 1 : 0);

  // Files with unsaved edits, and the one whose tab asks whether to save them before it closes.
  const unsavedPaths = useDirtyPaths(explorerKey);
  const createdPaths = useCreatedPaths(explorerKey);
  const [askingClose, setAskingClose] = useState<string | null>(null);
  const {
    btw,
    ask: askBtw,
    dismiss: dismissBtw,
  } = useBtw(session?.threadId ?? null);

  // Files the user created, which the tree reads its open folders again for, and the palette's New file, which opens
  // the tree's name field.
  const [filesAdded, setFilesAdded] = useState(0);
  const [askNewFile, setAskNewFile] = useState(false);

  /**
   * Opens a new file named in the tree ("folder-name/rest") as an unsaved tab; nothing is written until it's saved.
   * Returns why it can't be, when the name is taken.
   */
  const createFile = useCallback(
    async (path: string): Promise<string | null> => {
      const at = path.lastIndexOf('/');
      const name = path.slice(at + 1);
      // Its folder may not exist yet (the name made it); then nothing in it can be in the way.
      // Pass `dotfiles: true` so creating a dotfile that already exists on disk is still caught on gitless folders.
      const there = await host
        .listDir(path.slice(0, Math.max(at, 0)), {
          dotfiles: true,
          ignored: true,
        })
        .then(list => list.find(e => e.name === name))
        .catch(() => undefined);

      if (there)
        return there.dir
          ? `${name} is a folder there`
          : `${name} already exists there`;
      startNewFile(explorerKey ?? '', path);
      setActiveTabId(openFileTab(path, {from: 'tree'}));

      return null;
    },
    [explorerKey, setActiveTabId, openFileTab],
  );

  const warnShared = Boolean(currentProject?.warnSharedCommits);
  // What git works on: the thread, or before a new thread starts, the checkout it will work in.
  const draftProjectId = threadId ? null : session?.projectId;
  const gitAt = useMemo<Checkout | null>(
    () =>
      readOnlyLocal
        ? null
        : (threadId ??
          (draftProjectId && !cloudHere
            ? {projectId: draftProjectId, worktreeId: placeWorktreeId}
            : null)),
    [readOnlyLocal, threadId, draftProjectId, cloudHere, placeWorktreeId],
  );

  const git = useGitState(gitAt, allChanges, transcript.running, warnShared);

  // Only what changed since the last commit: committed files drop out, and come back when edited again.
  // On gitless folders (and while git status is still loading, to avoid a flash), hide dotfile/dotfolder edits
  // (e.g. `.n8n-loop/...`) from the changes bar and review view.
  const changes = useMemo(() => {
    const visible =
      workspaceGitKnown && workspaceHasGit
        ? allChanges
        : allChanges.filter(c => !isDotfilePath(c.path));

    if (!git.state) return visible;
    const pending = new Set(git.state.uncommittedPaths);

    return visible.filter(c => pending.has(c.path));
  }, [allChanges, git.state, workspaceGitKnown, workspaceHasGit]);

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

  const sourceControlOpen = isMobile
    ? mobileToolsOpen && activePanelTab === 'changes'
    : panelOpen && activePanelTab === 'changes';

  const diffs = useFileDiffs(
    readOnlyLocal ? null : (session?.threadId ?? null),
    pageChanges,
    git.version,
    view.page.kind === 'changes' || sourceControlOpen,
  );

  const reviewState = useReview(
    session?.threadId ?? null,
    diffs,
    useMemo(() => changes.map(c => c.path), [changes]),
  );

  const review = reviewState.comments;
  const viewed = reviewState.viewed;
  // The thread's quotes and diff comments, for the transcript, the composer's tray and the Changes page alike; none
  // until there's a thread to keep them.
  const threadComments = session?.threadId ? reviewState : null;
  const pendingComments = pendingCount(threadComments);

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
      overview:
        workspace?.overview && !session?.threadId
          ? (workspace.activeProjectId ?? null)
          : null,
      board:
        boardOn && workspace?.board && !session?.threadId
          ? (workspace.activeProjectId ?? null)
          : null,
      view,
      settingsTab,
      settingsProvider,
      memoryView,
    },
    (l: NavLocation) => {
      const tab = l.view.tab;
      const projectEditor = coverOf(l.view, 'project')?.editor;

      // No thread (startup, a new unsaved thread) can't be reopened, so it's only reachable while still on none. The
      // Bots pages don't need theirs: they come back over whatever thread is open. Overview and Board reopen while
      // their project is there.
      return (
        (isHubPage(l) ||
          (l.overview
            ? (workspace?.projects.some(p => p.id === l.overview) ?? false)
            : l.board
              ? boardOn &&
                (workspace?.projects.some(p => p.id === l.board) ?? false)
              : l.thread === null
                ? !session?.threadId &&
                  !workspace?.overview &&
                  !(boardOn && workspace?.board)
                : (workspace?.threads.some(t => t.id === l.thread) ??
                  false))) &&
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

      if (l.view.page.kind === 'changes' || l.view.under?.kind === 'changes')
        showPanelForReview();
    },
  );

  // Cmd+P opens a file by name, whenever a project is open.
  const canQuickOpen = Boolean(explorerKey);

  // Read by the shortcuts once they're set up below; assigned each render with what's on screen then.
  const keys = useRef<{
    toggleTerminal(): void;
    close(): void;
    newThread(): void;
    newTab(): void;
    settings(): void;
    cycleTab(step: 1 | -1): void;
    pickTab(n: number | 'last'): void;
    panel(action: PanelShortcut): boolean;
  }>({
    toggleTerminal: () => {},
    close: () => {},
    newThread: () => {},
    newTab: () => {},
    settings: () => {},
    cycleTab: () => {},
    pickTab: () => {},
    panel: () => false,
  });

  const {paletteOpen, setPaletteOpen, paletteStart, quickOpen, setQuickOpen} =
    useAppShortcuts({
      local,
      canQuickOpen,
      onToggleTerminal: () => keys.current.toggleTerminal(),
      onCloseKey: () => keys.current.close(),
      onPanelKey: action => keys.current.panel(action),
      onNewKey: () => keys.current.newThread(),
      onNewTabKey: () => keys.current.newTab(),
      onSettingsKey: () => keys.current.settings(),
      onCycleTab: step => keys.current.cycleTab(step),
      onPickTab: n => keys.current.pickTab(n),
    });

  // Cmd+F finds in the window, as in Chrome; an open search follows the window to whatever it shows next.
  const findView = JSON.stringify([
    session?.threadId ?? null,
    activeTabId,
    showSettings,
    rail?.page ?? 'settings',
    showUsage,
    showChanges,
    editor ? [editor.projectId, editor.tab] : null,
  ]);

  useFindShortcut(findView);

  const cloudProgress = useCloudProgress(
    session?.threadId ?? null,
    where.placement === 'cloud',
  );

  // Settings overlays the current view, so closing it returns to where the user was.
  const openSettings = (tab?: SettingsTabId) => {
    if (tab) setSettingsTab(tab);
    dispatch({type: 'cover', cover: {kind: 'rail', page: 'settings'}});
  };

  useUpdateNotice(local, () => openSettings('updates'));
  // A server's name on its sign-in card opens it here.
  const openMcpSettings = () => openSettings('mcp');

  // Starting a thread from anywhere leaves the page covering the thread view (Bots, Usage, Settings).
  useEffect(() => {
    const leave = () => dispatch({type: 'leave'});
    window.addEventListener(NEW_THREAD_EVENT, leave);

    return () => window.removeEventListener(NEW_THREAD_EVENT, leave);
  }, [dispatch]);

  // Opening Overview or Board from anywhere leaves any cover or thread page, even when already open underneath.
  useEffect(() => {
    const onProjectPage = () => {
      dispatch({type: 'thread-shown', keepCovers: false});
      setContextOpen(false);
    };

    window.addEventListener(OPEN_OVERVIEW_EVENT, onProjectPage);
    window.addEventListener(OPEN_BOARD_EVENT, onProjectPage);

    return () => {
      window.removeEventListener(OPEN_OVERVIEW_EVENT, onProjectPage);
      window.removeEventListener(OPEN_BOARD_EVENT, onProjectPage);
    };
  }, [dispatch]);

  // The host notifies about a bot's cards only while the user can't see its conversation: a page over it counts.
  const threadCovered = Boolean(frontCover(view));
  useEffect(() => {
    void host.coverThread(threadCovered);
  }, [threadCovered]);

  // A notification the user clicked opens its thread in front of whatever page was showing.
  useEffect(
    () => host.onShowThread(() => dispatch({type: 'leave'})),
    [dispatch],
  );

  /** Runs a command in a new terminal tab of the checkout in view, and brings the tab to the front. */
  const runInTerminal = useCallback(
    async (command: string) => {
      if (!place || !shells || !explorerKey) return;

      try {
        const tab = await shells.openTerminalTab(place, explorerKey);
        telemetry.track('terminal_opened', {
          kind: place.placement === 'cloud' ? 'cloud' : 'local',
          source: 'user',
        });

        selectTab(tab.id);
        // The shell starts once its tab is drawn; what's written before then is typed when it does.
        await shells.terminalWrite(tab.terminalId, `${command}\r`);
      } catch (err) {
        console.error(err);
      }
    },
    [place, shells, explorerKey, selectTab],
  );

  /** Opens a link in a browser tab of the thread, or in the default browser when there's no thread to hold one. */
  const openBrowserTab = browserTabs.open;
  const openInBrowserTab = useCallback(
    async (url: string) => {
      const id = local ? await openBrowserTab() : null;
      if (!id || !local) return void window.open(url, '_blank');
      selectTab(id);
      await local.browserNavigate(id, url);
    },
    [local, openBrowserTab, selectTab],
  );

  const panelBadges = useMemo<Partial<Record<PanelTab, number>>>(
    () => ({changes: changes.length}),
    [changes.length],
  );

  const panelSize = useMemo(
    () => ({
      width: panelWidth.width,
      resizing: panelWidth.resizing,
      setResizing: panelWidth.setResizing,
      setWidth: panelWidth.setWidth,
    }),
    [
      panelWidth.width,
      panelWidth.resizing,
      panelWidth.setResizing,
      panelWidth.setWidth,
    ],
  );

  const onAskedNewFile = useCallback(() => setAskNewFile(false), []);
  const onSelectTreeFile = useCallback(
    (path: string) => setActiveTabId(openFileTab(path, {from: 'tree'})),
    [setActiveTabId, openFileTab],
  );

  const onRunCommandInTerminal = useCallback(
    (command: string) => {
      void runInTerminal(command);
    },
    [runInTerminal],
  );

  const onOpenDiffFile = useCallback(
    (path: string, stage: ChangeStage, base?: string) =>
      setActiveTabId(openFileTab(path, {diff: stage, base})),
    [setActiveTabId, openFileTab],
  );

  const onViewAllChanges = useCallback(
    () => openPage({kind: 'changes', all: true}),
    [openPage],
  );

  const onAskAgentText = useCallback(
    (text: string) => {
      void askAgent(text);
    },
    [askAgent],
  );

  const onOpenPortUrl = useCallback(
    (url: string) => {
      void openInBrowserTab(url);
    },
    [openInBrowserTab],
  );

  const front = frontCover(view);
  // The workspace's Overview or Board: its own page, with no thread open, so nothing of a thread's (tabs, files) shows.
  const overviewOpen =
    Boolean(currentProject && workspace?.overview) && !session?.threadId;

  const boardOpen =
    boardOn &&
    Boolean(currentProject && workspace?.board) &&
    !session?.threadId;

  const showingThreadArea =
    Boolean(currentProject) && !front && !overviewOpen && !boardOpen;

  const revealForExplorer =
    tabs.reveal?.key === explorerKey ? tabs.reveal : null;

  const selectedTreePath =
    showingThreadArea && tabs.active.file ? tabs.active.file.path : null;

  const localTerminalRunner =
    local && !cloudHere ? onRunCommandInTerminal : undefined;

  const localPlace = cloudHere ? null : place;
  const projectWorktrees = currentProject?.worktrees ?? EMPTY_WORKTREES;

  const panelContents = useMemo(
    () => ({
      files: (
        // Keyed by thread, so each thread's tree starts at its own project.
        <ProjectTree
          key={explorerKey}
          active={
            isMobile
              ? mobileToolsOpen && activePanelTab === 'files'
              : activePanelTab === 'files'
          }
          hasGit={workspaceGitKnown ? workspaceHasGit : null}
          reveal={revealForExplorer}
          // Re-read when the user made a file, or the agent may have.
          refresh={filesAdded + fileEdits}
          askNew={askNewFile}
          onAskedNew={onAskedNewFile}
          onCreate={createFile}
          selected={selectedTreePath}
          onSelect={onSelectTreeFile}
          search={fileSearch}
        />
      ),
      agents: (
        <AgentSessionsPanel
          place={place}
          active={
            isMobile
              ? mobileToolsOpen && activePanelTab === 'agents'
              : activePanelTab === 'agents'
          }
          hasGit={workspaceHasGit}
          onRun={localTerminalRunner}
        />
      ),
      changes: (
        <SourceControl
          at={gitAt}
          project={currentProject ?? undefined}
          place={localPlace ?? undefined}
          changes={changes}
          diffs={diffs}
          statuses={statuses}
          comments={review}
          viewed={viewed}
          git={git}
          running={transcript.running}
          cloud={cloudHere}
          active={
            isMobile
              ? mobileToolsOpen && activePanelTab === 'changes'
              : activePanelTab === 'changes'
          }
          worktrees={projectWorktrees}
          onOpenFile={onOpenDiffFile}
          onViewAll={onViewAllChanges}
          onAskAgent={onAskAgentText}
        />
      ),
      ports: (
        <PortsPanel
          place={localPlace}
          active={
            isMobile
              ? mobileToolsOpen && activePanelTab === 'ports'
              : activePanelTab === 'ports'
          }
          onOpenUrl={onOpenPortUrl}
        />
      ),
      scripts: (
        <ScriptsPanel
          place={localPlace}
          active={
            isMobile
              ? mobileToolsOpen && activePanelTab === 'scripts'
              : activePanelTab === 'scripts'
          }
          onOpenInTerminal={localTerminalRunner}
        />
      ),
    }),
    [
      explorerKey,
      isMobile,
      mobileToolsOpen,
      activePanelTab,
      workspaceGitKnown,
      workspaceHasGit,
      revealForExplorer,
      filesAdded,
      fileEdits,
      askNewFile,
      onAskedNewFile,
      createFile,
      selectedTreePath,
      onSelectTreeFile,
      fileSearch,
      place,
      localTerminalRunner,
      gitAt,
      currentProject,
      localPlace,
      changes,
      diffs,
      statuses,
      review,
      viewed,
      git,
      transcript.running,
      cloudHere,
      projectWorktrees,
      onOpenDiffFile,
      onViewAllChanges,
      onAskAgentText,
      onOpenPortUrl,
    ],
  );

  const rightPanelHeader = useMemo(
    () =>
      barPosition === 'top' ? (
        <PanelTabs
          tab={activePanelTab}
          onTab={setPanelTab}
          tabs={shownPanelTabs}
          badges={panelBadges}
          position={barPosition}
          onPosition={setBarPosition}
        />
      ) : (
        <PanelTitle tab={activePanelTab} />
      ),
    [
      barPosition,
      activePanelTab,
      setPanelTab,
      shownPanelTabs,
      panelBadges,
      setBarPosition,
    ],
  );

  const rightPanelTabs = useMemo(
    () =>
      barPosition === 'side' && (
        <PanelTabs
          tab={activePanelTab}
          onTab={setPanelTab}
          tabs={shownPanelTabs}
          badges={panelBadges}
          position={barPosition}
          onPosition={setBarPosition}
        />
      ),
    [
      barPosition,
      activePanelTab,
      setPanelTab,
      shownPanelTabs,
      panelBadges,
      setBarPosition,
    ],
  );

  if (!settings || !workspace || !session)
    return (
      <AppLoading
        error={loadError}
        onRetry={retryLoad}
        onSkip={settings && workspace && !session ? skipLoad : undefined}
      />
    );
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

  const projectTab = editor?.tab ?? 'general';

  const project = currentProject;
  const thread = workspace.threads.find(t => t.id === session.threadId);
  const ready = Boolean(project && !session.error);
  // Usage, like settings, overlays the current view, so closing it returns to where the user was.
  const showingUsage = front?.kind === 'usage';
  // The Bots pages cover the thread the same way.
  const hubPage = front?.kind === 'hub' ? front.hub : null;

  // While a page covers the thread (Bots, Usage, the new project form), the sidebar shows no thread or
  // project as open.
  // Bots' places and conversations live under Bots, not in the project lists.
  const listedWorkspace =
    botProjectIds.size === 0
      ? workspace
      : {
          ...workspace,
          projects: workspace.projects.filter(p => !botProjectIds.has(p.id)),
          threads: workspace.threads.filter(
            t => !botProjectIds.has(t.projectId),
          ),
        };

  const sidebarWorkspace =
    hubPage || showingUsage || editingProject === null
      ? {...listedWorkspace, activeProjectId: null, activeThreadId: null}
      : listedWorkspace;

  // The conflicts page belongs to one checkout, and shows while that checkout is in view.
  const conflictsOpen =
    showingThreadArea && pageOf('conflicts')?.place === where.key;

  const newArtifactOpen = showingThreadArea && Boolean(pageOf('new-artifact'));

  const contextPageOpen =
    showingThreadArea && showContext && Boolean(session.threadId);

  const changesOpen =
    showingThreadArea &&
    showChanges &&
    pageChanges.length > 0 &&
    Boolean(session.threadId);

  // An open page shows when it's the one in front and the chat wasn't brought in front of it; it stays a tab either way.
  const showingConflicts = conflictsOpen && pageInFront('conflicts');
  const showingNewArtifact = newArtifactOpen && pageInFront('new-artifact');
  const showingContextPage = contextPageOpen && pageInFront('context');
  const showingChanges = changesOpen && pageInFront('changes');

  const {active} = tabs;
  const showingTool = showingThreadArea && Boolean(active.tool);
  const showingArtifact =
    showingThreadArea &&
    Boolean(active.artifact || active.file || active.command || active.browser);

  // A tab other than the conversation is in front, covering it.
  const showingTab = showingTool || showingArtifact;
  const showingProjectPage =
    Boolean(front) ||
    overviewOpen ||
    boardOpen ||
    showingConflicts ||
    showingNewArtifact ||
    showingContextPage ||
    showingChanges;

  const archivedAt = thread?.archivedAt ?? null;
  const isArchived = archivedAt !== null;
  const canAttach = ready && !showingProjectPage && !showingTab && !isArchived;
  const hasItems = transcript.items.length > 0;
  const finishedTurns = isArchived
    ? transcript.items.filter(item => item.kind === 'turn-end').length
    : 0;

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
    if (overviewOpen && !opening) return 'overview';
    if (boardOpen && !opening) return 'board';
    // A thread being opened is a conversation whose turns are on their way, not a new thread's page.
    if (opening) return 'transcript';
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

  // Each project's threads, for the dot on its rail icon. Reviews live inside the thread they review, and a bot's own
  // threads in its conversation.
  const threadsByProject = new Map<string, ThreadSummary[]>();

  const botThreads: ThreadSummary[] = [];

  for (const t of workspace.threads) {
    if (t.archivedAt || t.reviewOf || t.privateTo) continue;

    if (botProjectIds.has(t.projectId)) {
      botThreads.push(t);
      continue;
    }

    const list = threadsByProject.get(t.projectId);
    if (list) list.push(t);
    else threadsByProject.set(t.projectId, [t]);
  }

  // The bot whose conversation is open, if one is.
  const openBotOf =
    thread && botProjectIds.has(thread.projectId)
      ? botsView?.bots.find(b => b.threadId === thread.id)
      : undefined;

  const restoreArchivedThread =
    isArchived && thread
      ? () => {
          void archiveThreads([thread.id], false);
          showNotice({
            tone: 'done',
            title: 'Thread restored',
            lines: [thread.title],
          });
        }
      : undefined;

  const forkArchivedThread =
    isArchived && thread && !openBotOf && !readOnlyLocal && finishedTurns > 0
      ? () => {
          void fork(finishedTurns);
        }
      : undefined;

  const deleteArchivedThread =
    isArchived && thread && !openBotOf
      ? () => {
          void host.deleteThread(thread.id);
          showNotice({
            tone: 'done',
            title: 'Thread deleted',
            lines: [thread.title],
          });
        }
      : undefined;

  // A bot's conversation is a chat, not a project: no file tree of its hidden folder, no changes, no panel to open.
  const panelAllowed = showingThreadArea && !openBotOf;
  // Its panel lists the requests it handed other bots instead.
  const requestsAllowed = showingThreadArea && Boolean(openBotOf);
  const botRequests = openBotOf
    ? botsView?.requests?.[openBotOf.id]
    : undefined;

  const rightOpen =
    (panelOpen && panelAllowed) || (requestsOpen && requestsAllowed);

  // A thread a bot started works in the bot's place, whose own folder is named by the bot's id on disk: it reads as the
  // bot's name instead. Folders the bot was given to work in keep theirs.
  const placeBot =
    project && botProjectIds.has(project.id)
      ? botsView?.bots.find(b => b.projectId === project.id)
      : undefined;

  const sourceNames =
    placeBot && project
      ? new Map(
          project.sources.flatMap(s =>
            s.kind === 'folder' && !placeBot.folders?.includes(s.path)
              ? [[s.id, placeBot.name] as const]
              : [],
          ),
        )
      : undefined;

  // The column lists the bots while a Bots page, or a bot's conversation opened from there, is in front.
  const botsColumn =
    !showingMemory &&
    !showSettings &&
    (isBotsPage(hubPage) ||
      (column.bots &&
        !hubPage &&
        Boolean(openBotOf) &&
        !showingUsage &&
        editingProject === undefined));

  // Bots remember whether the sidebar is shown apart from the rest of the app.
  const sidebarScope = botsColumn ? 'bots' : 'main';
  const columnShown = isSidebarOpen(sidebarScope);
  const toggleSidebar = () => toggleSidebarIn(sidebarScope);

  // The bot Bots is on: the one whose settings or conversation are open. None on a new bot.
  const pickedBot = !botsColumn
    ? undefined
    : hubPage?.page === 'bot'
      ? hubPage.id
        ? botsView?.bots.find(b => b.id === hubPage.id)
        : undefined
      : hubPage
        ? undefined
        : openBotOf;

  // What the rail marks: the page in front, else what the column lists.
  const railView: RailView = showingMemory
    ? {kind: 'memory'}
    : showSettings
      ? {kind: 'settings'}
      : botsColumn
        ? {
            kind: 'bots',
            botId: pickedBot?.id ?? null,
            creating: hubPage?.page === 'bot' && hubPage.id === null,
          }
        : showingUsage || editingProject !== undefined
          ? {kind: 'none'}
          : column.section.kind === 'home'
            ? {kind: 'home'}
            : {kind: 'project', projectId: column.section.projectId};

  const openHub = (next: HubView) => {
    if (isBotsPage(next)) column.openBots();
    dispatch({type: 'cover', cover: {kind: 'hub', hub: next}});
  };

  // A thread opened from a page over the thread view, e.g. Bots.
  const openFromPage = (id: string) => {
    // Opening another thread leaves the page on its own. Leaving it first would add the old thread to history between
    // the page and the thread, so Back would land there instead of on the page.
    if (id === session?.threadId) dispatch({type: 'uncover', kind: 'hub'});
    void host.openThread(id);
  };

  // A bot's conversation, which stays under Bots.
  const openBot = (bot: Bot) => {
    column.openBots();
    rememberBot(bot.id);
    if (bot.threadId === session?.threadId)
      dispatch({type: 'uncover', kind: 'hub'});
    void host.openThread(bot.threadId);
  };

  // Bots opens on a conversation: the one open, else the last one, else a new bot. Nothing until the bots are read.
  const openBots = () => {
    if (!botsView) return;
    const bot = openBotOf ?? lastBot(botsView);
    if (bot) openBot(bot);
    else openHub({page: 'bot', id: null});
  };

  // Back from Bots (or switching to Workspaces): returns to where Workspaces was left, at the thread last open.
  const openWorkspaces = () => {
    if (botsColumn) column.leaveBots();
    dispatch({type: 'leave'});
    if (!openBotOf) return;

    const page = column.lastPage;

    // A draft, while it's still listed (not archived or sent).
    if (page && 'draft' in page) {
      const {projectId, worktreeId, placement: at} = page.draft;
      const listed =
        listedWorkspace.projects.some(p => p.id === projectId) &&
        keptDrafts.has(newThreadKey(projectId, worktreeId, at ?? 'local'));

      if (listed) {
        void host.newThread(projectId, worktreeId ?? undefined, at);

        return;
      }
    }

    const last =
      page && 'threadId' in page
        ? listedWorkspace.threads.find(
            t => t.id === page.threadId && !t.archivedAt,
          )
        : undefined;

    if (last) {
      void host.openThread(last.id);

      return;
    }

    // With no thread left from before, the latest one, so the page matches the column.
    let latest: ThreadSummary | null = null;

    for (const t of listedWorkspace.threads) {
      if (t.archivedAt || t.automationId || t.reviewOf || t.privateTo) continue;
      if (!latest || t.updatedAt > latest.updatedAt) latest = t;
    }

    const first = listedWorkspace.projects[0];
    if (latest) void host.openThread(latest.id);
    else if (first) void host.newThread(first.id);
  };

  // Leaving a bot's settings, or a new bot's, lands on a conversation; with no bot left, on what was under the page.
  const leaveBotPage = (gone?: string) => {
    const bot =
      openBotOf && openBotOf.id !== gone ? openBotOf : lastBot(botsView, gone);

    if (bot) openBot(bot);
    else dispatch({type: 'uncover', kind: 'hub'});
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

  const sessionWorktreeId = thread
    ? thread.worktreeId
    : workspace.activeWorktreeId;

  const brokenWorktree =
    session.errorSource === 'project' && sessionWorktreeId
      ? project?.worktrees.find(w => w.id === sessionWorktreeId && w.problem)
      : undefined;

  const worktreeCard = project && brokenWorktree && (
    <WorktreeErrorCard
      projectId={project.id}
      worktree={brokenWorktree}
      layout={thread ? 'banner' : 'page'}
      threads={
        workspace.threads.filter(
          t => t.worktreeId === brokenWorktree.id && t.archivedAt === null,
        ).length
      }
    />
  );

  const newThread = (targetProjectId?: string) => {
    const target =
      typeof targetProjectId === 'string'
        ? listedWorkspace.projects.find(p => p.id === targetProjectId)
        : project && !botProjectIds.has(project.id)
          ? project
          : listedWorkspace.projects[0];

    if (!target) return;
    dispatch({type: 'to-thread'});
    const nextPlacement = workspace.local === false ? 'cloud' : placement;
    const nextWorktree =
      target.id === project?.id ? (placeWorktreeId ?? undefined) : undefined;

    void host.newThread(target.id, nextWorktree, nextPlacement);
  };

  // The path's place step, for a git checkout only: a project without git never reads of branches.
  const placeWorktree = placeWorktreeId
    ? project?.worktrees.find(w => w.id === placeWorktreeId)
    : undefined;

  const placeStep = !place
    ? null
    : placeWorktree
      ? {kind: 'worktree' as const, label: placeWorktree.name}
      : placement === 'cloud'
        ? {kind: 'cloud' as const, label: checkoutGit?.branch ?? 'Cloud'}
        : checkoutGit?.git && checkoutGit.branch
          ? {kind: 'branch' as const, label: checkoutGit.branch}
          : null;

  const openProject = (next: Project | null, tab: ProjectTabId = 'general') =>
    dispatch({
      type: 'cover',
      cover: {kind: 'project', editor: {projectId: next?.id ?? null, tab}},
    });

  const closeProject = () => dispatch({type: 'uncover', kind: 'project'});

  /** Opens the conflicts page for a checkout, going to it first (as it was left) if it isn't in view. */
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

    void returnToPlace(workspace.threads, target);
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
      if (!showingThreadArea || !shells) return;
      if (showingTool) selectTab(null);
      else tabs.showTerminal();
    },
    // As in a browser, Cmd+W closes the tab in front. With a thread's chat in front it goes to a new thread in the
    // project; on a new thread's page, with nothing left to leave, it does nothing: closing the window there read as
    // the app quitting. Cmd+Q quits.
    close: () => {
      if (showingTab && activeTabId) closeStripTab(activeTabId);
      else if (shownPage) shownPage.close();
      else if (showingStrip && session.threadId && project) newThread();
    },
    // Cmd+N starts a new thread in the open one's project, on its branch or worktree, from wherever the user is.
    newThread: () => {
      if (project) newThread();
    },
    // Cmd+T opens the new-artefact tab, from the chat or any other tab.
    newTab: () => {
      if (showingStrip) openPage({kind: 'new-artifact'});
    },
    // Cmd+, opens Settings on the tab it was last left on, from wherever the user is.
    settings: () => openSettings(),
    cycleTab: step => {
      if (!showingStrip) return;
      const at = Math.max(0, stops.indexOf(frontStop));
      goToStop(stops[(at + step + stops.length) % stops.length]!);
    },
    pickTab: n => {
      if (!showingStrip) return;
      const stop = n === 'last' ? stops.at(-1) : stops[n - 1];
      if (stop) goToStop(stop);
    },
    panel: action => {
      // Not in a bot's conversation, which has no files panel.
      if (!panelAllowed) return false;
      if (
        action !== 'toggle' &&
        action !== 'search' &&
        !shownPanelTabs.includes(action)
      )
        return false;

      if (action === 'toggle') setPanelOpen(open => !open);
      // A tab's shortcut closes the panel when that tab is already in front, as in an editor.
      else if (action !== 'search' && panelOpen && activePanelTab === action)
        setPanelOpen(false);
      else {
        setPanelOpen(true);
        setPanelTab(action === 'search' ? 'files' : action);
        if (action === 'search') setFileSearch(n => n + 1);
      }

      return true;
    },
  };

  /**
   * From the sidebar: goes to a checkout (as it was left) and opens the artefacts page there.
   */
  const openArtifactsAt = async (target: Place) => {
    if (!local && target.placement !== 'cloud') return;
    dispatch({type: 'to-thread'});

    try {
      openPage({kind: 'new-artifact'});
      if (place && samePlace(place, target)) return;
      artifactsAfterSwitch.current = target.projectId;
      await returnToPlace(workspace.threads, target);
    } catch (err) {
      artifactsAfterSwitch.current = null;
      console.error(err);
    }
  };

  /** What the box sends: with comments waiting, all of them as one message, what was typed as their note. */
  const withComments = (text: string) => {
    if (!threadComments || pendingComments === 0) return text;
    const message = commentsMessage(threadComments, text);
    threadComments.clearAll();

    return message;
  };

  const composer = (docked: boolean) => (
    <Composer
      draftKey={draftKey}
      docked={docked}
      focusOnMount={!session?.threadId}
      skills={skillsView?.skills}
      mentions={{
        chat: openBotOf ? 'bot' : 'project',
        projectId: session.projectId,
        threadId: session.threadId,
      }}
      placeholder={openBotOf ? `Message ${openBotOf.name}…` : undefined}
      // A bot's conversation is a chat: the box only says who it goes to. Its model and policy are in its settings.
      sameHint={Boolean(openBotOf)}
      bot={Boolean(openBotOf)}
      disabled={!ready}
      running={transcript.running}
      awaiting={awaitingUser(transcript.items)}
      whileRunning={settings?.messageWhileRunning}
      sending={sending}
      restored={restored}
      onRestored={clearRestored}
      onComposingChange={openBotOf ? undefined : setThreadComposing}
      attachments={attachments}
      onSend={(text, files) => void send(withComments(text), files)}
      // A blank thread has no turn to wait for, so only a real one queues.
      onQueue={
        session.threadId
          ? (text, files) => void queue(withComments(text), files)
          : undefined
      }
      onBtw={session.threadId ? askBtw : undefined}
      tray={
        threadComments && (
          <ThreadCommentsContext.Provider value={threadComments}>
            <CommentsTray />
          </ThreadCommentsContext.Provider>
        )
      }
      comments={pendingComments}
      onStop={stop}
      left={
        openBotOf ? undefined : (
          <ComposerControls
            settings={settings}
            session={session}
            onSettings={setSettings}
            onAddModel={() => {
              setSettingsTab('models');
              openSettings();
            }}
          />
        )
      }
      above={
        <>
          {openBotOf ? (
            // Only what the user still has to act on: messages waiting for the bot to finish. Ones handed to it already
            // show in the conversation, as sent.
            <>
              <BtwCard btw={btw} onDismiss={dismissBtw} />
              <BotRequestsScope
                bot={openBotOf}
                view={botsView}
                threads={workspace.threads}
              >
                <RequestsLine
                  requests={botRequests}
                  open={requestsOpen && botPanelTab === 'requests'}
                  onOpen={() => {
                    const showing = requestsOpen && botPanelTab === 'requests';
                    setBotPanelTab('requests');
                    setRequestsOpen(!showing);
                  }}
                />
              </BotRequestsScope>
              <QueueBar
                queued={queued.filter(m => !m.steering)}
                running={transcript.running}
                held={false}
                threads={workspace.threads}
                projects={workspace.projects}
                onAction={(id, action) => void actOnQueued(id, action)}
              />
            </>
          ) : (
            <>
              <BtwCard btw={btw} onDismiss={dismissBtw} />
              {/* First, so the commands stack above the queue and changes like the other tabs. */}
              <JobBar items={transcript.items} />
              <CloudProgressBar progress={cloudProgress} />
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
                botQueuePaused={botQueueState.paused}
                botQueuePauseReason={botQueueState.reason}
                running={transcript.running}
                held={where.gitJobs.length > 0}
                threads={workspace.threads}
                projects={workspace.projects}
                onAction={(id, action) => void actOnQueued(id, action)}
                onSetBotQueuePaused={paused => void setBotQueuePaused(paused)}
              />
              <ChangesBar
                // A commit queued behind one thread's run mustn't go off in another thread.
                key={session.threadId ?? 'new'}
                changes={changes}
                diffs={diffs}
                git={git}
                running={transcript.running}
                onOpen={openChanges}
                // Staging comes first, so another thread may be open by the time the request goes: it's this one's.
                onAskAgent={({text, intent}) => void askAgent(text, intent)}
                agentCommitAsked={
                  agentCommitAsked !== null &&
                  agentCommitAsked === session.threadId
                }
                onAgentCommitSeen={() => setAgentCommitAsked(null)}
                onCommitted={() => closePage('changes')}
                threadId={session.threadId}
              />
            </>
          )}
          {contextOpen && session.contextWindow ? (
            <ContextPanel
              contextTokens={transcript.contextTokens}
              contextWindow={session.contextWindow}
              breakdown={transcript.contextBreakdown}
              onNewChat={openBotOf ? undefined : newThread}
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
        project && !openBotOf ? (
          <WorkspaceLine
            project={project}
            sourceNames={sourceNames}
            worktreeId={placeWorktreeId}
            placement={placement}
            // Only a blank thread can still change where it runs.
            placements={session.threadId ? undefined : workspace.placements}
            onPlacement={p => void host.newThread(project.id, undefined, p)}
            onPlace={
              session.threadId
                ? undefined
                : id =>
                    void host.newThread(project.id, id ?? undefined, placement)
            }
            onNewWorktree={
              canNewWorktree(project.id)
                ? () => requestNewWorktree(project.id)
                : undefined
            }
            onGoToWorktree={id =>
              void returnToPlace(workspace.threads, {
                projectId: project.id,
                worktreeId: id,
                placement,
              })
            }
            onOpenTerminal={shells ? tabs.showTerminal : undefined}
            // The thread's own calls from the usage ledger: the figure the usage page shows, whatever model it runs on
            // now. A fork's copied turns are its source's spend, not this thread's.
            cost={threadCost(session.spend)}
            onShowCost={() => {
              threadContext.selectFromEnd(0);
              openPage({kind: 'context'});
            }}
          />
        ) : null
      }
    />
  );

  /** Opens the right panel (or mobile tools sheet) on the file tree, with the folder ("folder-name/rest") shown when given. */
  const showFiles = (dir?: string) => {
    if (isMobile) setMobileToolsOpen(true);
    else setPanelOpen(true);
    setPanelTab('files');
    if (dir) tabs.revealPath(dir, true);
  };

  // Leaves overlays and pages so whatever the palette opens is what's in front.
  const toThread = () => dispatch({type: 'to-thread'});

  const openThreadId = session.threadId;
  const paletteCommands = () =>
    appCommands({
      settings,
      modelId: session.modelId,
      threadEffort: openThreadId ? session.threadEffort : null,
      threads: workspace?.threads ?? [],
      currentThreadId: session.threadId ?? null,
      projectName: id => workspace?.projects.find(p => p.id === id)?.name,
      placeName: t => {
        const p = workspace?.projects.find(x => x.id === t.projectId);
        if (!p) return undefined;
        if (t.worktreeId)
          return p.worktrees.find(w => w.id === t.worktreeId)?.name;
        if (t.placement === 'cloud') return 'Cloud';

        // Local only needs saying when the project has somewhere else to be.
        if (!p.worktrees.length && !p.cloud) return undefined;

        // Named as the sidebar names it: by its branch, unless its repositories are on different ones.
        const status = cachedWorktreeStatus(p.id, 'local');
        const branches = new Set(status?.current.repos?.map(r => r.branch));

        return (branches.size < 2 && status?.branch) || 'Local';
      },
      projects: workspace?.projects.filter(p => !botProjectIds.has(p.id)),
      currentProjectId: project?.id ?? null,
      switchProject: id => {
        toThread();
        void host.newThread(id);
      },
      files: explorerKey
        ? {
            open: path => {
              toThread();
              setActiveTabId(openProjectFile(path));
            },
            show: dir => {
              toThread();
              showFiles(dir);
            },
            create: () => {
              toThread();
              showFiles();
              setAskNewFile(true);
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
      openBots,
      toggleTerminal:
        project && shells ? () => keys.current.toggleTerminal() : undefined,
      newThread:
        project && !botProjectIds.has(project.id)
          ? () => {
              toThread();
              newThread();
            }
          : undefined,
      newWorktree:
        project && canNewWorktree(project.id)
          ? () => {
              toThread();
              requestNewWorktree(project.id);
            }
          : undefined,
      openThread: id => {
        toThread();
        void host.openThread(id);
      },
      toggleSidebar,
      openMemory,
      openSettings,
      threadSubagentModelId: session.threadSubagentModelId,
      selectModel: id => void host.selectModel(id).then(setSettings),
      // In a thread, that thread's effort alone; otherwise the model's, which new threads start with.
      setEffort: (id, effort) =>
        void (
          openThreadId
            ? host.settings({
                type: 'settings.setThreadAccess',
                threadId: openThreadId,
                effort,
              })
            : host.updateModel(id, {effort})
        ).then(setSettings),
      setSubagentModel: openThreadId
        ? modelId =>
            void host
              .settings({
                type: 'settings.setThreadSubagentModel',
                threadId: openThreadId,
                modelId,
              })
              .then(setSettings)
        : undefined,
      threadSubagentEffort: session.threadSubagentEffort,
      setSubagentEffort: openThreadId
        ? effort =>
            void host
              .settings({
                type: 'settings.setThreadSubagentEffort',
                threadId: openThreadId,
                effort,
              })
              .then(setSettings)
        : undefined,
      reportProblem:
        thread && canExport() ? () => openExport(thread.id) : undefined,
      importThread: canExport() ? () => void openImport() : undefined,
    });

  const scrollToFile = (path: string) =>
    document.getElementById(anchor(path))?.scrollIntoView({block: 'start'});

  /** The chat to the front; an open page stays open behind it, as a tab. */
  const toChat = () => dispatch({type: 'chat'});

  // A page of the conversation (Context, Code Review, …), a tab of its own until it's closed.
  const pageTab = (
    label: string,
    icon: ReactNode,
    kind: ThreadPage['kind'],
    shown: boolean,
  ): StripPage => ({
    id: `page:${kind}`,
    label,
    icon: <span className="contents [&_svg]:shrink-0">{icon}</span>,
    shown: shown && !showingTab,
    show: () => dispatch({type: 'show-page', kind}),
    close: () => closeStop(`page:${kind}`, () => closePage(kind)),
  });

  // Code review first: it stays open while another page opens and closes beside it.
  const threadPages: StripPage[] = [
    ...(changesOpen
      ? [
          pageTab(
            'Code Review',
            <FileDiffIcon size={14} />,
            'changes',
            showingChanges,
          ),
        ]
      : []),
    ...(conflictsOpen
      ? [
          pageTab(
            'Conflicts',
            <GitMergeIcon size={14} />,
            'conflicts',
            showingConflicts,
          ),
        ]
      : newArtifactOpen
        ? [
            pageTab(
              'New artefact',
              <LayersIcon size={14} />,
              'new-artifact',
              showingNewArtifact,
            ),
          ]
        : contextPageOpen
          ? [
              pageTab(
                'Context',
                <GaugeIcon size={14} />,
                'context',
                showingContextPage,
              ),
            ]
          : []),
  ];

  const shownPage = threadPages.find(p => p.shown);

  const localFiles = !cloudThread && placement !== 'cloud';

  // What the thread has open besides the conversation, listed in the order it was opened.
  const openItems = buildStripItems({
    tabs,
    artifacts,
    threadId,
    cloudThread,
    localFiles,
    unsavedPaths,
    createdPaths,
    terminalCwds,
  });

  // A browser page the agent still works in folds back into the chat's peek rather than closing out from under it.
  // A file with unsaved edits comes to the front and asks whether to save them first.
  const closeStripTab = (id: string) => {
    if (id === tabs.peekBrowser?.id) return toChat();
    const file = fileTabs.tabs.find(t => t.id === id);

    if (file && !file.pick && unsavedPaths.has(file.path)) {
      selectTab(id);
      setAskingClose(id);

      return;
    }

    closeTabNow(id);
  };

  // Closing the stop in front goes back to the one it was switched to from, wherever it sits in the strip, as a
  // browser does; only once, so closing on from there takes neighbours. Closing one behind leaves the front as it is.
  const closeStop = (stop: string, close: () => void) => {
    const inFront = stop === frontStop;
    const next = inFront ? recentStops.before(stop, stops) : undefined;

    if (inFront) recentStops.closing(stop);
    close();
    if (next) goToStop(next);
  };

  const closeTabNow = (id: string) => closeStop(id, () => closeTab(id));

  // The strip from left to right, for the keys that move along it: the chat, the tabs, then the open pages.
  const stops = [
    'chat',
    ...openItems.map(i => i.id),
    ...threadPages.map(p => p.id),
  ];

  const frontStop =
    showingTab && activeTabId ? activeTabId : (shownPage?.id ?? 'chat');

  const goToStop = (stop: string) => {
    const page = threadPages.find(p => p.id === stop);
    if (stop === 'chat') toChat();
    else if (page) page.show();
    else selectTab(stop);
  };

  // The strip shows in every thread, with just Chat and + until something else opens. A bot's conversation is a chat
  // and only gets it once something (a page it showed, a file) opens beside it.
  const showingStrip =
    Boolean(place) &&
    showingThreadArea &&
    !showSettings &&
    editingProject === undefined &&
    (!openBotOf || stops.length > 1);

  const mainColumn = (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {showingStrip && place && (
        <TabStrip
          items={openItems}
          activeId={showingTab ? activeTabId : null}
          pages={threadPages}
          onChat={toChat}
          onSelect={selectTab}
          onNewArtifact={() => openPage({kind: 'new-artifact'})}
          onRename={(id, title) =>
            void shells
              ?.renameTab(place, id, title)
              .catch((err: unknown) => console.error(err))
          }
          onClose={closeStripTab}
        />
      )}
      {isArchived &&
        thread &&
        archivedAt !== null &&
        showingThreadArea &&
        !showingProjectPage &&
        !showSettings &&
        editingProject === undefined &&
        restoreArchivedThread &&
        deleteArchivedThread && (
          <ArchivedThreadBar
            key={thread.id}
            archivedAt={archivedAt}
            retentionDays={settings.archiveRetentionDays}
            onRestore={restoreArchivedThread}
            onFork={forkArchivedThread}
            onDelete={deleteArchivedThread}
          />
        )}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        {/* The conversation stays laid out under a tool tab, so it comes back exactly where it was. */}
        <div
          className={cn(
            'flex min-h-0 min-w-0 flex-1 flex-col',
            showingTab && 'invisible',
          )}
          inert={showingTab}
        >
          <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
            <div
              ref={setBackdropHost}
              aria-hidden
              className="pointer-events-none absolute inset-0"
            />
            <BackdropHostContext.Provider value={backdropHost}>
              <main
                ref={pageRef}
                style={pageFade}
                className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto md:[scrollbar-gutter:stable_both-edges]"
              >
                <MainPage
                  kind={mainKind}
                  scroller={pageEl}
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
                  bots={botsView}
                  queued={queued}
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
                  opening={opening}
                  readOnly={readOnlyLocal}
                  transcriptStore={transcriptStore}
                  hasItems={hasItems}
                  keyFix={keyFix}
                  sessionKeyFix={sessionKeyFix}
                  worktreeCard={worktreeCard || undefined}
                  composer={mainKind === 'new-thread' && composer(true)}
                  local={Boolean(local)}
                  send={send}
                  askAgent={askAgent}
                  answer={answer}
                  fork={fork}
                  nav={{
                    openHub,
                    leaveBotPage,
                    openThread: openFromPage,
                    openBot,
                    openSettings,
                    openProject,
                    closeProject,
                    editProject,
                    uncover: kind => dispatch({type: 'uncover', kind}),
                    openPage,
                    closePage,
                    newThread: project ? newThread : undefined,
                    showFiles: () => showFiles(),
                    showTab: setActiveTabId,
                    onAgentCommitAsked: setAgentCommitAsked,
                  }}
                />
              </main>
            </BackdropHostContext.Provider>

            {/* Only while the chat is in front: a tab drawn over it would hide the peek, which would still
              capture the page every second or so, and capturing a page that's on screen makes it blink. */}
            {tabs.peekBrowser &&
              !showingTab &&
              !showingProjectPage &&
              project &&
              hasItems && (
                // Lined up with the composer's right edge, just above it.
                <div className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden md:[scrollbar-gutter:stable_both-edges]">
                  <div className="mx-auto flex w-full max-w-(--content-width) justify-end px-6 pt-4 pb-2">
                    <BrowserPeek
                      tab={tabs.peekBrowser}
                      onOpen={() => selectTab(tabs.peekBrowser!.id)}
                      onClose={tabs.closePeek}
                    />
                  </div>
                </div>
              )}
          </div>

          {!showingProjectPage && project && session.error && hasItems && (
            <ComposerDock bot={Boolean(openBotOf)} className="pb-10">
              {worktreeCard ||
                (session.errorSource === 'settings' &&
                isAuthError(session.error) ? (
                  <KeyFixContext.Provider value={sessionKeyFix}>
                    <KeyErrorCard text={session.error} offer resends={false} />
                  </KeyFixContext.Provider>
                ) : (
                  <Alert variant="destructive">
                    <CircleAlertIcon />
                    <AlertDescription>{session.error}</AlertDescription>
                  </Alert>
                ))}
            </ComposerDock>
          )}

          {!showingProjectPage &&
            project &&
            !session.error &&
            !isArchived &&
            (hasItems || opening) &&
            (readOnlyLocal ? (
              <ComposerDock bot={false} className="pb-4 max-md:pb-3">
                <div className="flex items-center gap-2.5 rounded-xl border border-hairline-soft bg-surface-soft/70 px-3.5 py-2.5 text-muted">
                  <LaptopIcon className="size-4 shrink-0 text-muted-soft" />
                  <div className="min-w-0 flex-1">
                    <p className="type-caption font-medium text-ink">
                      Local thread · Read-only on web
                    </p>
                    <p className="type-micro text-muted-soft">
                      Open n8n Loop on your Mac to continue this conversation.
                    </p>
                  </div>
                </div>
              </ComposerDock>
            ) : (
              composer(true)
            ))}
        </div>

        <ThreadTabDeck
          hasProject={Boolean(project)}
          place={place}
          tabs={tabs}
          artifacts={artifacts}
          activeTabId={activeTabId}
          showingTool={showingTool}
          showingArtifact={showingArtifact}
          columnShown={!isMobile && columnShown}
          artifactSidebarHost={isMobile ? null : artifactSidebarHost}
          gitAt={gitAt}
          gitVersion={git.version + git.indexVersion}
          explorerKey={explorerKey}
          viewed={viewed}
          onToggleViewed={path => reviewState.toggleViewed(path)}
          filePulse={filePulse}
          askingClose={askingClose}
          setAskingClose={setAskingClose}
          hiddenAsk={hiddenAsk}
          setHiddenAsk={setHiddenAsk}
          answer={answer}
          onOpenArtifactTab={openArtifactTab}
          onToChat={toChat}
          onCloseTabNow={closeTabNow}
          onRestartToolTab={id =>
            void (
              place &&
              shells
                ?.restartTab(place, id)
                .catch((err: unknown) => console.error(err))
            )
          }
          onFileCreated={path => {
            setFilesAdded(n => n + 1);
            tabs.revealPath(path);
          }}
          onShowFolder={dir => showFiles(dir)}
        />
      </div>
    </div>
  );

  const hubTitle = hubPage
    ? hubPage.page === 'bot'
      ? hubPage.id
        ? (botsView?.bots.find(b => b.id === hubPage.id)?.name ?? 'Bot')
        : 'New bot'
      : 'Bots'
    : null;

  const totalSpend = (usage.entries ?? []).reduce(
    (sum, e) =>
      sum + (typeof e.cost === 'number' ? e.cost : (e.cost?.total ?? 0)),
    0,
  );

  const usageTotalLabel =
    totalSpend > 0 ? `$${totalSpend.toFixed(totalSpend >= 10 ? 0 : 2)}` : null;

  return (
    // Artifacts show as cards in the transcript and in their own tabs, so the whole shell sees them.
    <ArtifactsContext.Provider value={artifactsContext}>
      <BotPeersContext.Provider value={allBotPeers}>
        <OpenMcpSettingsContext.Provider value={openMcpSettings}>
          <MentionDirectoryContext.Provider value={mentionDirectory}>
            {/* Quote and Comment on a selection anywhere in the thread; the composer's tray shows what's pending. */}
            <ThreadCommentsContext.Provider value={threadComments}>
              {!isMobile && !isArchived && <QuoteCapture />}
            </ThreadCommentsContext.Provider>
            {isMobile ? (
              <MobileShell
                workspace={workspace}
                listedWorkspace={listedWorkspace}
                threadsByProject={threadsByProject}
                project={project}
                thread={thread}
                place={place}
                placeLabel={placeStep?.label ?? null}
                botsView={botsView}
                botThreads={botThreads}
                openBotOf={openBotOf}
                memoryPendingCount={memory.pending.length}
                usageTotalLabel={usageTotalLabel}
                showSettings={showSettings}
                settingsTab={settingsTab}
                onSettingsTab={t => {
                  setSettingsProvider(null);
                  setSettingsTab(t);
                }}
                showingMemory={showingMemory}
                memoryLabel={memoryLabel}
                memoryNav={
                  <MemoryNav
                    data={memory}
                    view={memoryView}
                    onView={setMemoryView}
                  />
                }
                showingUsage={showingUsage}
                editingProject={editingProject}
                projectTab={projectTab}
                onProjectTab={selectProjectTab}
                hubTitle={hubTitle}
                showingChanges={showingChanges}
                showingConflicts={showingConflicts}
                showingContext={showingContextPage}
                showingNewArtifact={showingNewArtifact}
                onNewThread={newThread}
                onOpenThread={() => {
                  dispatch({type: 'to-thread'});
                }}
                readOnly={readOnlyLocal}
                hasGit={workspaceHasGit}
                onNewProject={() => openProject(null)}
                onEditProject={openProject}
                onOpenBot={openBot}
                onNewBot={() => openHub({page: 'bot', id: null})}
                onBotSettings={bot => openHub({page: 'bot', id: bot.id})}
                onOpenMemory={openMemory}
                onOpenSettings={openSettings}
                onOpenUsage={() =>
                  dispatch({type: 'cover', cover: {kind: 'usage'}})
                }
                onOpenPalette={() => setPaletteOpen(true)}
                onLeaveCovers={() => {
                  dispatch({type: 'leave'});
                  if (showingChanges) closePage('changes');
                  if (showingConflicts) closePage('conflicts');
                  if (showingContextPage) closePage('context');
                  if (showingNewArtifact) closePage('new-artifact');
                }}
                onOpenConflicts={openConflicts}
                onOpenTerminal={target => void openArtifactsAt(target)}
                onReviewAll={() => openPage({kind: 'changes', all: true})}
                onOpenContext={() => openPage({kind: 'context'})}
                artifacts={artifacts}
                onOpenArtifact={at => setActiveTabId(openArtifactTab(at))}
                changesCount={readOnlyLocal ? 0 : changes.length}
                conflictsCount={
                  readOnlyLocal ? 0 : conflicts.active ? conflicts.count : 0
                }
                panelAllowed={panelAllowed && !readOnlyLocal}
                shownPanelTabs={shownPanelTabs}
                activePanelTab={activePanelTab}
                onPanelTab={setPanelTab}
                panels={panelContents}
                sourceControl={panelContents.changes}
                toolsSheetOpen={mobileToolsOpen}
                onToolsSheetOpenChange={setMobileToolsOpen}
                botPanelAllowed={requestsAllowed && Boolean(openBotOf)}
                botPanelHeader={
                  <BotPanelTabs tab={botPanelTab} onTab={setBotPanelTab} />
                }
                botPanelBody={
                  openBotOf &&
                  (botPanelTab === 'folders' ? (
                    <FoldersPanel
                      bot={openBotOf}
                      sources={project?.sources ?? []}
                    />
                  ) : (
                    <BotRequestsScope
                      bot={openBotOf}
                      view={botsView}
                      threads={workspace.threads}
                    >
                      <RequestsPanel requests={botRequests} />
                    </BotRequestsScope>
                  ))
                }
                mainContent={mainColumn}
              />
            ) : (
              <div
                data-sidebar={columnShown ? 'open' : 'hidden'}
                data-resizing={sidebarWidth.resizing || undefined}
                className={cn(
                  'group/app flex h-full flex-col',
                  sidebarWidth.resizing && 'cursor-col-resize select-none',
                )}
                style={
                  {
                    '--sidebar-width': `${sidebarWidth.width}px`,
                  } as CSSProperties
                }
              >
                <WindowBar
                  sidebarOpen={columnShown}
                  onToggleSidebar={toggleSidebar}
                  canGoBack={history.canGoBack}
                  canGoForward={history.canGoForward}
                  onBack={history.back}
                  onForward={history.forward}
                  panelOpen={rightOpen}
                  onTogglePanel={
                    panelAllowed
                      ? () => setPanelOpen(open => !open)
                      : requestsAllowed
                        ? () => setRequestsOpen(open => !open)
                        : undefined
                  }
                >
                  <Titlebar
                    settingsTab={
                      showSettings && !showingMemory ? settingsTab : null
                    }
                    settingsPage={
                      settingsTab === 'models'
                        ? settings?.credentials.find(
                            c => c.id === settingsProvider,
                          )?.name
                        : undefined
                    }
                    onSettingsTab={tab => {
                      setSettingsProvider(null);
                      setSettingsTab(tab);
                    }}
                    memory={showingMemory ? memoryLabel : null}
                    hub={
                      hubPage &&
                      (() => {
                        const editing =
                          hubPage.page === 'bot' && hubPage.id
                            ? botsView?.bots.find(b => b.id === hubPage.id)
                            : undefined;

                        return {
                          // A bot's settings read Bots / its name / Settings, its name leading back to its chat.
                          page:
                            hubPage.page !== 'bot'
                              ? undefined
                              : hubPage.id
                                ? editing && 'Settings'
                                : 'New bot',
                          bot: editing && {
                            name: editing.name,
                            onOpen: () => openBot(editing),
                          },
                          onSection: () => leaveBotPage(),
                        };
                      })()
                    }
                    // A bot's conversation names Bots rather than its hidden place.
                    bot={Boolean(openBotOf)}
                    projectTab={editingProject ? projectTab : null}
                    creatingProject={editingProject === null}
                    overview={overviewOpen && !front}
                    board={boardOpen && !front}
                    projectSettings={editingProject ?? undefined}
                    project={project}
                    place={placeStep && {...placeStep, onNewThread: newThread}}
                    tabs={
                      place && (
                        <TabPath
                          threadId={thread?.id}
                          threadTitle={(() => {
                            // An untitled thread is stored as 'New thread'; the path reads it as just 'New'.
                            const title = thread?.title;

                            return title && title !== 'New thread'
                              ? title
                              : 'New';
                          })()}
                          covered={showingTab || threadPages.length > 0}
                          onConversation={toChat}
                          // A bot keeps its one conversation: no new thread beside it, and it can't be archived.
                          onNewThread={openBotOf ? undefined : newThread}
                          boardStages={
                            !boardOn || openBotOf || !project
                              ? undefined
                              : projectBoardStages(project.board)
                          }
                          archivable={!openBotOf}
                          archivedAt={archivedAt}
                          onViewArchived={
                            project
                              ? () => void host.openOverview(project.id)
                              : undefined
                          }
                          onRestore={restoreArchivedThread}
                          onFork={forkArchivedThread}
                          onDelete={deleteArchivedThread}
                          conflicts={
                            conflicts.active && !showingConflicts
                              ? {
                                  count: conflicts.count,
                                  open: () => openConflicts(place),
                                }
                              : null
                          }
                        />
                      )
                    }
                    showingUsage={showingUsage}
                    onNewThread={newThread}
                  />
                </WindowBar>
                {/* Sidebar and page are one card on the floor: rounded on the outside, split only by the sidebar's hairline. Each
        half has the card's edge shadow, clipped off on the side where they meet so the seam doesn't stack three lines. */}
                <div className="flex min-h-0 flex-1 [background:var(--color-floor)]">
                  <AppRail
                    view={railView}
                    projects={listedWorkspace.projects}
                    threadsByProject={threadsByProject}
                    memorySuggestions={memory.pending.length}
                    creatingProject={editingProject === null}
                    sidebarCollapsed={!columnShown}
                    onHome={() => {
                      column.openHome();
                      dispatch({type: 'leave'});
                    }}
                    onProjects={openWorkspaces}
                    onBots={openBots}
                    onProject={id => {
                      column.openProject(id);
                      dispatch({type: 'leave'});
                    }}
                    onNewProject={() => openProject(null)}
                    bots={(botsView?.bots ?? []).map(b => ({
                      id: b.id,
                      name: b.name,
                      face: b.face,
                      shape: b.shape,
                      thread: botThreads.find(t => t.id === b.threadId),
                    }))}
                    onBot={id => {
                      const bot = botsView?.bots.find(b => b.id === id);
                      if (bot) openBot(bot);
                    }}
                    onNewBot={() => openHub({page: 'bot', id: null})}
                    onMemory={openMemory}
                    onSettings={() => openSettings()}
                    onAccountSettings={() => openSettings('cloud')}
                  />
                  {/* Stays mounted so state like scroll position is kept; hidden snaps immediately without animating width,
          avoiding per-frame layout reflows across the main pane and its ResizeObservers. */}
                  <div
                    className="relative mb-2 w-(--sidebar-width) shrink-0 overflow-hidden rounded-l-(--radius-frame) shadow-(--shadow-card-edge) [clip-path:inset(-4px_0_-4px_-4px)] group-data-[sidebar=hidden]/app:hidden"
                    inert={!columnShown}
                  >
                    <SidebarResizeHandle
                      width={sidebarWidth.width}
                      onWidth={sidebarWidth.setWidth}
                      onResizing={sidebarWidth.setResizing}
                    />
                    <Sidebar
                      workspace={sidebarWorkspace}
                      section={column.section}
                      currentProjectId={workspace.activeProjectId}
                      onNewThread={newThread}
                      onEditProject={openProject}
                      onOpenCloudSettings={() => openSettings('cloud')}
                      settingsTab={
                        showSettings && !showingMemory ? settingsTab : null
                      }
                      onSettingsTab={tab => {
                        setSettingsProvider(null);
                        setSettingsTab(tab);
                      }}
                      modeSwitch={{
                        mode: botsColumn ? 'bots' : 'projects',
                        onProjects: openWorkspaces,
                        onBots: openBots,
                        projectsDot: botsColumn
                          ? (sideNeed(
                              listedWorkspace.projects.flatMap(
                                p => threadsByProject.get(p.id) ?? [],
                              ),
                            )?.dot ?? null)
                          : null,
                        botsDot: !botsColumn
                          ? (sideNeed(botThreads)?.dot ?? null)
                          : null,
                      }}
                      botsNav={
                        botsColumn ? (
                          <BotsNav
                            view={botsView}
                            threads={botThreads}
                            projects={listedWorkspace.projects}
                            botId={pickedBot?.id ?? null}
                            creating={
                              hubPage?.page === 'bot' && hubPage.id === null
                            }
                            onNewBot={() => openHub({page: 'bot', id: null})}
                            onSettings={bot =>
                              openHub({page: 'bot', id: bot.id})
                            }
                            onToggleMute={bot =>
                              void host
                                .muteBot(bot.id, !bot.muted)
                                .catch((err: unknown) => console.error(err))
                            }
                            // Deleting the bot in front moves to another; any other leaves the page as it is.
                            onDelete={bot =>
                              confirmDeleteBot(bot, () => {
                                if (bot.id === pickedBot?.id)
                                  leaveBotPage(bot.id);
                              })
                            }
                            onRunRoutine={runRoutineNow}
                          />
                        ) : null
                      }
                      memoryNav={
                        showingMemory ? (
                          <MemoryNav
                            data={memory}
                            view={memoryView}
                            onView={setMemoryView}
                          />
                        ) : null
                      }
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
                      onOpenThread={() => {
                        dispatch({type: 'uncover', kind: 'usage'});
                        dispatch({type: 'uncover', kind: 'project'});
                        dispatch({type: 'uncover', kind: 'hub'});
                      }}
                      onOpenConflicts={openConflicts}
                      onOpenTerminal={target => void openArtifactsAt(target)}
                      changesView={
                        // The files are in the right panel; the guide's steps or the review's findings take the sidebar.
                        showingChanges &&
                        reviewMode === 'guide' &&
                        reviewState.guide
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
                          : null
                      }
                      contextView={
                        showingContextPage
                          ? {
                              turns: threadContext.turns.map((t, i, all) => ({
                                text: threadContext.context?.messages[t.user]
                                  ? textOf(
                                      threadContext.context.messages[t.user]!,
                                    )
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

                  {/* The background shorthand also overrides any image layers a theme gives [data-chrome]. With the
          sidebar hidden the page is the whole card, so its left corners round too. */}
                  <div
                    data-chrome="main"
                    className="relative mr-2 mb-2 flex min-w-0 flex-1 overflow-hidden rounded-r-(--radius-frame) shadow-(--shadow-card-edge) [clip-path:inset(-4px_-4px_-4px_0)] [background:var(--color-surface)] group-data-[sidebar=hidden]/app:rounded-l-(--radius-frame) group-data-[sidebar=hidden]/app:[clip-path:none]"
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

                    {mainColumn}
                    {requestsOpen && requestsAllowed && openBotOf && (
                      <PanelAside
                        size={panelWidth}
                        header={
                          <BotPanelTabs
                            tab={botPanelTab}
                            onTab={setBotPanelTab}
                          />
                        }
                      >
                        {botPanelTab === 'folders' ? (
                          <FoldersPanel
                            bot={openBotOf}
                            sources={project?.sources ?? []}
                          />
                        ) : (
                          <BotRequestsScope
                            bot={openBotOf}
                            view={botsView}
                            threads={workspace.threads}
                          >
                            <RequestsPanel requests={botRequests} />
                          </BotRequestsScope>
                        )}
                      </PanelAside>
                    )}
                    {panelOpen && panelAllowed && (
                      <RightPanel
                        tab={activePanelTab}
                        shown={shownPanelTabs}
                        size={panelSize}
                        header={rightPanelHeader}
                        tabs={rightPanelTabs}
                        panels={panelContents}
                      />
                    )}
                  </div>
                </div>
              </div>
            )}
            <CommandPalette
              open={paletteOpen}
              onOpenChange={setPaletteOpen}
              commands={paletteCommands}
              startAt={paletteStart}
            />
            <QuickOpen
              open={quickOpen && canQuickOpen}
              onOpenChange={setQuickOpen}
              recent={fileTabs.tabs.flatMap(t => (t.pick ? [] : [t.path]))}
              projects={listedWorkspace.projects}
              currentProjectId={project?.id ?? null}
              onSwitchProject={id => {
                toThread();
                void host.newThread(id);
              }}
              places={
                project
                  ? quickOpenPlaces(
                      project.worktrees,
                      checkoutGit?.git ? checkoutGit.branch : null,
                    )
                  : []
              }
              currentWorktreeId={placeWorktreeId}
              onSwitchPlace={worktreeId => {
                if (!project) return;
                toThread();
                void returnToPlace(workspace.threads, {
                  projectId: project.id,
                  worktreeId,
                  placement: 'local',
                });
              }}
              onOpen={path => {
                toThread();
                setActiveTabId(openProjectFile(path));
              }}
            />
            {!local && <WebFindBar view={findView} />}
            <ExportDialog />
            <ImportDialog
              projects={workspace.projects}
              activeProjectId={workspace.activeProjectId}
              settings={settings}
            />
            <UnexpectedSignOutDialog />
          </MentionDirectoryContext.Provider>
        </OpenMcpSettingsContext.Provider>
      </BotPeersContext.Provider>
    </ArtifactsContext.Provider>
  );
}
