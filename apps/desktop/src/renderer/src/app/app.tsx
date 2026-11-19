import type {Checkout} from '@n8n-loop/protocol/host-api/inputs';
import type {UpdateState} from '@n8n-loop/protocol/host-api/ipc';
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
  type CommandCall,
  CommandView,
  FileView,
  isArtifactTabId,
  isCommandTabId,
  isFileTabId,
  ProjectTree,
  useArtifactTabs,
  useCommandTabs,
  useFileTabs,
  versionAt,
} from '@/features/artifacts';
import {
  HubNav,
  HubPages,
  type HubView,
  inboxCounts,
  inboxItems,
  isHubView,
  runNumber,
  StartedBy,
  useAutomations,
} from '@/features/automations';
import {
  AgentPanel,
  agentAsk,
  browsingNow,
} from '@/features/browser/agent-panel';
import {BrowserPeek} from '@/features/browser/browser-peek';
import {
  browserTitle,
  BrowserView,
  isBrowserTabId,
  useBrowserTabs,
} from '@/features/browser/browser-view';
import {
  anchor,
  ChangesBar,
  ChangesPage,
  fileChanges,
  touchesFiles,
  fileStatus,
  formatReview,
  GuideNav,
  type ReviewMode,
  ReviewNav,
  SourceControl,
  useFileDiffs,
  useGitState,
  useReview,
} from '@/features/changes';
import {ChecksPanel} from '@/features/checks/checks-panel';
import {appCommands} from '@/features/command-palette/app-commands';
import {CommandPalette} from '@/features/command-palette/command-palette';
import {QuickOpen} from '@/features/command-palette/quick-open';
import {isQuickOpenShortcut} from '@/features/command-palette/quick-open-logic';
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
import {ConflictsPage, useConflicts} from '@/features/conflicts';
import {
  ContextPage,
  ContextPanel,
  ContextToggle,
  textOf,
  useThreadContext,
  observationsAt,
  windowAt,
} from '@/features/context-meter';
import {
  factoryCommands,
  type FactoryLocation,
  FactoryNav,
  FactoryPages,
  isFactoryLocation,
  useFactory,
  useFactoryFolder,
} from '@/features/factory';
import {useFeatureFlag} from '@/features/feature-flags';
import {useFindShortcut} from '@/features/find/use-find-shortcut';
import {
  BackdropHostContext,
  CloudSetup,
  NewThread,
  StartError,
  Welcome,
} from '@/features/home';
import {McpIconsContext, useMcpIcons} from '@/features/mcp';
import {
  MemoryNav,
  MemoryPage,
  type MemoryView,
  useMemory,
} from '@/features/memory';
import {Onboarding} from '@/features/onboarding';
import {PortsPanel} from '@/features/ports/ports-panel';
import {ProjectPage, type ProjectTabId} from '@/features/projects';
import {
  SETTINGS_TABS,
  SettingsPage,
  type SettingsTabId,
} from '@/features/settings';
import {
  Sidebar,
  SidebarResizeHandle,
  useSidebarOpen,
  useSidebarWidth,
} from '@/features/sidebar';
import {useSkills} from '@/features/skills';
import {
  NewArtifactPage,
  TabPath,
  ToolView,
  usePlaceTabs,
} from '@/features/tabs';
import {
  canExport,
  ExportDialog,
  ImportDialog,
  ImportedBanner,
  openExport,
  openImport,
} from '@/features/thread-bundle';
import {
  awaitingUser,
  commandInput,
  commandState,
  JobBar,
} from '@/features/transcript';
import {
  KeyErrorCard,
  KeyFixContext,
} from '@/features/transcript/key-error-card';
import {isAuthError} from '@/features/transcript/transcript-reducer';
import {UsageCard, UsagePage, useUsage} from '@/features/usage';
import {totalCost} from '@/lib/cost';
import {host, local as localApi, NEW_THREAD_EVENT} from '@/lib/host';
import {showNotice} from '@/lib/notify';
import {cn} from '@/lib/utils';

import {AppLoading} from './app-loading';
import {AppRail} from './app-rail';
import {LiveTranscriptView} from './live-transcript-view';
import {panelShortcut} from './panel-shortcut';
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
import {useAppState} from './use-app-state';
import {useCloudProgress} from './use-cloud-progress';
import {useItemsDerived} from './use-items-derived';
import {isHubPage, type NavLocation, useNavHistory} from './use-nav-history';
import {useProjectEditor} from './use-project-editor';
import {useScrollFade} from './use-scroll-fade';
import {
  isBoolean,
  isNullableString,
  oneOf,
  useStoredState,
} from './use-stored-state';
import {WindowBar} from './window-bar';

const CONTEXT_KEY = 'rokura.contextPage';
const CHANGES_KEY = 'rokura.changesPage';

/**
 * What the model is told when the user continues a turn that filled the context window. The session condenses the
 * conversation into observations before sending it; the transcript shows a marker instead.
 */
const CONDENSE_MESSAGE =
  'Your previous turn stopped because the conversation outgrew the context window. Continue the task from where you left off, keeping what you read focused (search, read_file with offset and limit, no large outputs).';

/** What the model is told when the user continues an interrupted turn; the transcript shows a marker instead. */
const RESUME_MESSAGE =
  'Your previous turn was interrupted because n8n Loop closed while you were working. Continue the task from where you left off. Calls that were cut off say so in their results: check the current state of anything that was in progress before redoing it.';

/**
 * What the model is told when the user continues a turn they stopped; the transcript shows a divider instead.
 */
const CONTINUE_MESSAGE =
  'I stopped your previous turn and now want you to carry on with it. Pick up exactly where you stopped, without repeating or summarizing what you already did: if you were mid-sentence, continue from the next word. Calls that were cut off say so in their results: check the current state of anything that was in progress before redoing it.';

/** What the model is told when the user continues a turn that failed in the model call; the card above shows it continued. */
const RETRY_MESSAGE =
  'Your previous turn failed partway because of an error calling the model, not because of anything you did. Continue the task from where you left off. Calls that were cut off say so in their results: check the current state of anything that was in progress before redoing it.';

/** What the agent is asked from the conflicts page. */
const RESOLVE_MESSAGE =
  "A merge here hit conflicts. Resolve them: look at `git status`, fix each conflicted file, stage them and finish the merge. Don't discard either side's changes without saying so.";

const placeKey = (projectId: string, worktreeId: string | null) =>
  `${projectId}:${worktreeId ?? ''}`;

/** The version whose update notice was shown, so it shows once. */
let updateOffered: string | undefined;

export function App() {
  // Terminals and tabs need a host on this machine; without one their buttons are hidden.
  const local = localApi();
  // The rail pages, and where in them, survive a refresh.
  const [showSettings, setShowSettings] = useStoredState(
    'rokura.showSettings',
    false,
    isBoolean,
  );

  // First-run setup covers the app until it's finished or skipped; shown while no model has a key.
  const [onboarding, setOnboarding] = useState(false);
  const [showUsage, setShowUsage] = useStoredState(
    'rokura.showUsage',
    false,
    isBoolean,
  );

  // The Inbox or an Automations page, shown over the thread like usage.
  const [hub, setHub] = useStoredState<HubView | null>(
    'rokura.hub',
    null,
    isHubView,
  );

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

  // Memory and Factory are rail pages like settings: `showSettings` says one is open, this says which.
  const [railPage, setRailPage] = useStoredState<
    'settings' | 'memory' | 'factory'
  >(
    'rokura.railPage',
    'settings',
    oneOf(['settings', 'memory', 'factory'] as const),
  );

  // Factory's project and page; its project follows the open thread's until the user picks another there.
  const [factoryAt, setFactoryAt] = useStoredState<FactoryLocation | null>(
    'rokura.factory',
    null,
    isFactoryLocation,
  );

  const [memoryView, setMemoryView] = useStoredState<MemoryView>(
    'rokura.memoryView',
    'scope:user',
    (v): v is MemoryView =>
      v === 'pending' ||
      v === 'thread' ||
      (typeof v === 'string' && v.startsWith('scope:')),
  );

  const [editor, setEditor] = useProjectEditor();
  const [contextOpen, setContextOpen] = useState(false);
  // An agent commit asked for from the review page, for the changes bar to show once it's back.
  const [agentCommitAsked, setAgentCommitAsked] = useState(false);
  const [pageRef, pageFade] = useScrollFade<HTMLElement>();
  // An artifact's tab puts its versions over the sidebar while it's in front.
  const [artifactSidebarHost, setArtifactSidebarHost] =
    useState<HTMLDivElement | null>(null);

  // Behind the page and edge to edge with the card, past the scrollbar gutter the page reserves.
  const [backdropHost, setBackdropHost] = useState<HTMLDivElement | null>(null);

  /** The checkout (by `placeKey`) whose conflicts page is open; it shows while that checkout is the one in view. */
  const [conflictsFor, setConflictsFor] = useState<string | null>(null);
  const [showChanges, setShowChangesState] = useState(
    () => localStorage.getItem(CHANGES_KEY) === '1',
  );

  // Code review and context are pages of the conversation, so opening one brings its tab to the front.
  // Code review lists its files in the right panel, so opening it opens the panel on them.
  const setShowChanges = (open: boolean) => {
    if (open) {
      setActiveTabId(null);
      setConflictsFor(null);
      setShowNewArtifactState(false);
      setPanelOpen(true);
      setPanelTab('changes');
      localStorage.setItem(CHANGES_KEY, '1');
    } else localStorage.removeItem(CHANGES_KEY);
    setShowChangesState(open);
  };

  // Files first; the guide is opened by choice, per thread.
  const [reviewMode, setReviewMode] = useState<ReviewMode>('files');

  const [showContext, setShowContextState] = useState(
    () => localStorage.getItem(CONTEXT_KEY) === '1',
  );

  // Remembered so a refresh stays on the context page, like the project pages.
  const setShowContext = (open: boolean) => {
    if (open) {
      setActiveTabId(null);
      setConflictsFor(null);
      setShowNewArtifactState(false);
      localStorage.setItem(CONTEXT_KEY, '1');
    } else localStorage.removeItem(CONTEXT_KEY);
    setShowContextState(open);
  };

  // The page to start a terminal or open any of the thread's artifacts, a page of the conversation like Context.
  const [showNewArtifact, setShowNewArtifactState] = useState(false);
  // The project the sidebar asked to open the artefacts page in: it opens once that project's thread is shown,
  // since showing another thread closes the conversation's pages.
  const artifactsAfterSwitch = useRef<string | null>(null);

  const setShowNewArtifact = (open: boolean) => {
    if (open) {
      setActiveTabId(null);
      setConflictsFor(null);
      setShowChangesState(false);
      setShowContextState(false);
    }

    setShowNewArtifactState(open);
  };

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

  // The tab in front: an artifact of the thread, a tool tab of its checkout, or null for the conversation.
  const [activeTabId, setActiveTabId] = useState<string | null>(null);
  // The tool tab last in front, which Ctrl+` returns to.
  const lastToolTab = useRef<string | null>(null);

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
      // A session refresh (settings, a running turn) stays on this page. Opening another thread leaves it.
      if (!navigated) return;

      // Archiving or deleting the open thread from a list (the project page, the inbox) keeps that list in view.
      if (!replaced) {
        setShowSettings(false);
        setShowUsage(false);
        setHub(null);
        setEditor(undefined);
      }

      setShowContext(false);
      setContextOpen(false);
      setShowChanges(false);
      setShowNewArtifactState(false);
      setActiveTabId(null);
      setReviewMode('files');

      if (
        artifactsAfterSwitch.current &&
        artifactsAfterSwitch.current === info.projectId
      ) {
        artifactsAfterSwitch.current = null;
        setShowNewArtifactState(true);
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

  const artifactTabs = useArtifactTabs(threadId, artifacts);
  const openArtifactTab = artifactTabs.open;
  // An artifact of another thread picked on the new-tab page: it opens once that thread and its transcript are shown.
  const [openAfterSwitch, setOpenAfterSwitch] = useState<{
    threadId: string;
    group: string;
  } | null>(null);

  useEffect(() => {
    if (
      !openAfterSwitch ||
      openAfterSwitch.threadId !== threadId ||
      !artifacts.byGroup.has(openAfterSwitch.group)
    )
      return;
    setOpenAfterSwitch(null);
    setActiveTabId(
      openArtifactTab({group: openAfterSwitch.group, n: null, page: 0}),
    );
  }, [openAfterSwitch, threadId, artifacts, openArtifactTab]);

  // The right panel's file tree and the file tabs it opens are keyed by thread, or by project on a new thread's page,
  // so files can be browsed before the first message.
  const explorerKey =
    threadId ?? (session?.projectId ? `new:${session.projectId}` : null);

  // Project files the user opened, from the transcript, the file tree or the palette.
  const fileTabs = useFileTabs(explorerKey);
  const openFileTab = fileTabs.open;
  // Commands' output the user opened full size from the transcript.
  const commandTabs = useCommandTabs(threadId);
  const openCommandTab = commandTabs.open;
  // What each open command tab shows: its call as the transcript has it now, live while it runs.
  const commandCalls = useMemo(() => {
    const calls = new Map<string, CommandCall>();
    if (commandTabs.tabs.length === 0) return calls;
    const wanted = new Set(commandTabs.tabs.map(t => t.callId));

    for (const item of transcript.items) {
      if (item.kind !== 'tool' || !wanted.has(item.id)) continue;
      const input = commandInput(item.input);

      if (input) {
        const {output, streamed, status, job} = commandState(item);
        calls.set(item.id, {
          ...input,
          output,
          ...(streamed !== undefined && {streamed}),
          status,
          ...(job?.state === 'running' && {jobId: job.id}),
        });
      }
    }

    return calls;
  }, [commandTabs.tabs, transcript.items]);

  // A file or folder the file tree was asked to show, for the tree it was asked in.
  const [reveal, setReveal] = useState<{
    key: string | null;
    path: string;
    n: number;
  } | null>(null);

  /** Opens a project file ("folder-name/rest") in its tab and shows it in the file tree; returns the tab's id. */
  const openProjectFile = useCallback(
    (path: string): string => {
      setReveal(prev => ({key: explorerKey, path, n: (prev?.n ?? 0) + 1}));

      return openFileTab(path);
    },
    [explorerKey, openFileTab],
  );

  const cloudThread =
    workspace?.threads.find(t => t.id === threadId)?.placement === 'cloud';

  // Built-in browser tabs, opened by the user or when the agent opens a page. The agent's pages don't take the
  // front: the chat stays put and its peek shows what the agent is doing, opening the tab when the user clicks it.
  // The browser tab the agent last acted in, which the chat's peek opens.
  const [agentBrowserId, setAgentBrowserId] = useState<string | null>(null);
  const browserTabs = useBrowserTabs(threadId, setAgentBrowserId);

  // What the agent needs from the user, shown beside a browser page so they can act without leaving it.
  const browserAsk = useMemo(
    () => agentAsk(transcript.items, transcript.running),
    [transcript.items, transcript.running],
  );

  // While the agent works in the browser and the chat is in front, a peek over the chat opens its page.
  const peekBrowser = browsingNow(transcript.items, transcript.running)
    ? (browserTabs.tabs.find(t => t.id === agentBrowserId) ??
      browserTabs.tabs.at(-1))
    : undefined;

  // The closing message the user hid, so it stays hidden until the agent says something new.
  const [hiddenAsk, setHiddenAsk] = useState<string | null>(null);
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

  const warnShared = Boolean(
    workspace?.projects.find(p => p.id === session?.projectId)
      ?.warnSharedCommits,
  );

  // Tool tabs belong to the place the thread works in: its worktree, or Local.
  const placeWorktreeId = session?.threadId
    ? (workspace?.threads.find(t => t.id === session.threadId)?.worktreeId ??
      null)
    : (workspace?.activeWorktreeId ?? null);

  // Cloud threads keep their files in a sandbox, so nothing on this computer (terminals, worktrees) applies to them.
  const placement = session?.threadId
    ? (workspace?.threads.find(t => t.id === session.threadId)?.placement ??
      'local')
    : (workspace?.activePlacement ?? 'local');

  // Nothing on this computer (files, terminals, ports) belongs to a thread or checkout in the cloud.
  const cloudHere = cloudThread || placement === 'cloud';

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

  const diffs = useFileDiffs(session?.threadId ?? null, changes, git.version);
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

  useEffect(() => {
    if (!workspace || !editor?.projectId) return;
    if (!workspace.projects.some(p => p.id === editor.projectId))
      setEditor(undefined);
  }, [workspace, editor, setEditor]);

  // Git changes waiting in the open thread's place, and the threads there they wait for.
  const inPlace = <T extends {worktreeId: string | null; placement: string}>(
    x: T,
  ) =>
    x.worktreeId === placeWorktreeId &&
    (placeWorktreeId !== null || x.placement === placement);

  const placeGitJobs = useMemo(
    () =>
      (workspace?.gitJobs ?? []).filter(
        j => j.projectId === session?.projectId && inPlace(j),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inPlace reads only the deps listed
    [workspace?.gitJobs, session?.projectId, placeWorktreeId, placement],
  );

  const placeThreads = useMemo(
    () =>
      placeGitJobs.length
        ? (workspace?.threads ?? []).filter(
            t => t.projectId === session?.projectId && inPlace(t),
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- inPlace reads only the deps listed
    [placeGitJobs, workspace?.threads, session?.projectId],
  );

  const toolTabs = usePlaceTabs(session?.projectId ?? null, placeWorktreeId);
  // Whether a tab of the current thread is still open; another thread's tabs are checked once it's shown.
  const tabOpen = (tab: string) =>
    browserTabs.tabs.some(t => t.id === tab) ||
    artifactTabs.tabs.some(t => t.id === tab) ||
    fileTabs.tabs.some(t => t.id === tab) ||
    commandTabs.tabs.some(t => t.id === tab) ||
    toolTabs.some(t => t.id === tab);

  const factoryOn = useFeatureFlag('factory');
  const factory = useFactory();
  const factoryLoc: FactoryLocation = factoryAt ?? {
    projectId: session?.projectId ?? workspace?.projects[0]?.id ?? null,
    at: {page: 'inbox'},
  };

  const factoryFolder = useFactoryFolder(
    showSettings && railPage === 'factory' && factoryOn
      ? factoryLoc.projectId
      : null,
    factoryLoc.at.page,
  );

  const factoryWaiting =
    factory?.work.filter(w => w.state === 'needs-you').length ?? 0;

  const history = useNavHistory(
    {
      thread: session?.threadId ?? null,
      tab: activeTabId,
      settings: showSettings,
      railPage,
      settingsTab,
      settingsProvider,
      memoryView,
      factory: factoryLoc,
      usage: showUsage,
      hub,
      editor,
      changes: showChanges,
      context: showContext,
    },
    (l: NavLocation) =>
      // No thread (startup, a new unsaved thread) can't be reopened, so it's only reachable while still on none. The
      // Inbox and Automations pages don't need theirs: they come back over whatever thread is open.
      (isHubPage(l) ||
        (l.thread === null
          ? !session?.threadId
          : (workspace?.threads.some(t => t.id === l.thread) ?? false))) &&
      (l.tab === null || l.thread !== session?.threadId || tabOpen(l.tab)) &&
      (!l.editor?.projectId ||
        (workspace?.projects.some(p => p.id === l.editor!.projectId) ?? false)),
    (l: NavLocation) => {
      // The page setters clear the tab, so they go first and the tab last.
      setShowChanges(l.changes);
      setShowContext(l.context);
      setConflictsFor(null);
      setShowSettings(l.settings);
      setRailPage(l.railPage);
      setSettingsTab(l.settingsTab as SettingsTabId);
      setSettingsProvider(l.settingsProvider);
      setMemoryView(l.memoryView as MemoryView);
      setFactoryAt(l.factory);
      setShowUsage(l.usage);
      setHub(l.hub);
      setEditor(l.editor);
      setActiveTabId(l.tab && tabOpen(l.tab) ? l.tab : null);
    },
  );

  const projectId = session?.projectId ?? null;
  const conflictPlace = useMemo(
    () => (projectId ? {projectId, worktreeId: placeWorktreeId} : null),
    [projectId, placeWorktreeId],
  );

  // Read again when a turn ends and when the workspace changes, as it does after the sidebar's branch actions.
  const conflicts = useConflicts(conflictPlace, `${transcript.running}`);
  const reloadConflicts = conflicts.reload;
  // With several agents running, pushes come in bursts as their turns start and end; one read covers a burst.
  useEffect(() => {
    const timer = setTimeout(() => void reloadConflicts(), 300);

    return () => clearTimeout(timer);
  }, [workspace, reloadConflicts]);

  // Ctrl+` flips between the conversation and a terminal, as in most editors. Capture phase, so it works while a
  // terminal has focus and the shell never sees it.
  const toggleTerminal = useRef<() => void>(() => undefined);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.metaKey || e.altKey || e.code !== 'Backquote') return;
      e.preventDefault();
      e.stopPropagation();
      toggleTerminal.current();
    };

    window.addEventListener('keydown', onKey, true);

    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Cmd+W leaves what sits over the thread (an artifact, a tab, code review) before it closes the window. Main sends
  // the key, since a focused frame or browser tab keeps it from this page.
  const closeKey = useRef<() => void>(() => window.close());
  useEffect(() => local?.onCloseKey(() => closeKey.current()), [local]);

  // Cmd+K (Ctrl+K elsewhere) opens the command palette. Capture phase, so a focused terminal doesn't take it.
  const [paletteOpen, setPaletteOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = navigator.platform.startsWith('Mac') ? e.metaKey : e.ctrlKey;
      if (!mod || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'k') return;
      e.preventDefault();
      e.stopPropagation();
      setPaletteOpen(open => !open);
    };

    window.addEventListener('keydown', onKey, true);

    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // The right panel's shortcuts (panel-shortcut.ts). Capture phase, like Cmd+K, so a focused control doesn't take them.
  const onPanelShortcut = useRef<(e: KeyboardEvent) => void>(() => undefined);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => onPanelShortcut.current(e);
    window.addEventListener('keydown', onKey, true);

    return () => window.removeEventListener('keydown', onKey, true);
  }, []);

  // Cmd+P (Ctrl+P elsewhere) opens a file by name. Shown only where the project's files are (see QuickOpen below).
  const [quickOpen, setQuickOpen] = useState(false);
  const canQuickOpen =
    Boolean(explorerKey) && !cloudThread && placement !== 'cloud';

  useEffect(() => {
    if (!canQuickOpen) {
      setQuickOpen(false);

      return;
    }

    const onKey = (e: KeyboardEvent) => {
      if (!isQuickOpenShortcut(e, navigator.platform.startsWith('Mac'))) return;
      // A terminal's Ctrl+P is the shell's.
      if ((e.target as Element | null)?.closest?.('.xterm')) return;
      e.preventDefault();
      e.stopPropagation();
      setPaletteOpen(false);
      setQuickOpen(open => !open);
    };

    window.addEventListener('keydown', onKey, true);

    return () => window.removeEventListener('keydown', onKey, true);
  }, [canQuickOpen]);

  // Cmd+F finds in the window, as in Chrome; an open search follows the window to whatever it shows next.
  useFindShortcut(
    JSON.stringify([
      session?.threadId ?? null,
      activeTabId,
      showSettings,
      railPage,
      showUsage,
      showChanges,
      editor ? [editor.projectId, editor.tab] : null,
    ]),
  );

  // A terminal tab to bring to the front once its checkout is in view. Going to another thread puts the conversation in
  // front first, so the tab waits until the checkout it belongs to is the one shown.
  const [pendingTab, setPendingTab] = useState<{
    place: string;
    id: string;
  } | null>(null);

  const placeInView = session?.projectId
    ? placeKey(session.projectId, placeWorktreeId)
    : null;

  useEffect(() => {
    if (!pendingTab || pendingTab.place !== placeInView) return;
    lastToolTab.current = pendingTab.id;
    setActiveTabId(pendingTab.id);
    setPendingTab(null);
  }, [pendingTab, placeInView]);

  const cloudProgress = useCloudProgress(session?.threadId ?? null);

  // A downloaded update offers a restart in a notice that stays until dismissed, once per version, so the 30-minute
  // checks don't bring a dismissed one back. Ignored, it installs on the next quit.
  useEffect(() => {
    if (!local) return;

    const offer = (s: UpdateState) => {
      if (s.status !== 'ready' || s.next === updateOffered) return;
      updateOffered = s.next;
      showNotice({
        id: 'update-ready',
        sticky: true,
        tone: 'info',
        title: `n8n Loop ${s.next} is ready`,
        lines: ['Restart to update, or it installs next time you quit.'],
        actions: [
          {
            label: 'Restart',
            primary: true,
            onClick: () => void local.updateInstall(),
          },
          {
            // The notice stays, so Restart is still there after reading them.
            label: 'Release notes',
            onClick: () => {
              setSettingsTab('updates');
              setShowUsage(false);
              setRailPage('settings');
              setShowSettings(true);
            },
          },
        ],
      });
    };

    // One that finished downloading before the app drew is offered too.
    void local.updateState().then(offer);

    return local.onUpdateChanged(offer);
  }, [local, setSettingsTab, setShowUsage, setRailPage, setShowSettings]);

  // Starting a thread from anywhere leaves the page covering the thread view (Inbox, Automations, Usage, Settings).
  useEffect(() => {
    const leave = () => {
      setShowSettings(false);
      setShowUsage(false);
      setHub(null);
      setEditor(undefined);
    };

    window.addEventListener(NEW_THREAD_EVENT, leave);

    return () => window.removeEventListener(NEW_THREAD_EVENT, leave);
  }, [setHub, setShowSettings, setShowUsage, setEditor]);

  // One object per checkout, so the panels' effects keyed on it run when it changes, not on every render.
  const placeProjectId = session?.projectId;
  const checkoutPlace = useMemo(
    () =>
      placeProjectId
        ? {projectId: placeProjectId, worktreeId: placeWorktreeId}
        : null,
    [placeProjectId, placeWorktreeId],
  );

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

  const project = workspace.projects.find(p => p.id === session.projectId);
  const thread = workspace.threads.find(t => t.id === session.threadId);
  const ready = Boolean(project && !session.error);
  // Usage, like settings, overlays the current view, so closing it returns to where the user was.
  const showingUsage =
    showUsage && !showSettings && editingProject === undefined;

  // The Inbox and Automations pages cover the thread the same way.
  const showingHub =
    hub !== null &&
    !showSettings &&
    !showingUsage &&
    editingProject === undefined;

  const hubPage = showingHub ? hub : null;

  // While a page covers the thread (Inbox, Automations, Usage), the sidebar shows no thread or project as open.
  const sidebarWorkspace =
    hubPage || showingUsage
      ? {...workspace, activeProjectId: null, activeThreadId: null}
      : workspace;

  // The conflicts page belongs to one checkout, and shows (over the other pages) while that checkout is in view.
  const showingConflicts =
    conflictsFor !== null &&
    conflictsFor === (project ? placeKey(project.id, placeWorktreeId) : null) &&
    !showSettings &&
    !showingUsage &&
    !showingHub &&
    editingProject === undefined;

  const showingNewArtifact =
    !showingConflicts &&
    showNewArtifact &&
    Boolean(project) &&
    !showSettings &&
    !showingUsage &&
    !showingHub &&
    editingProject === undefined;

  const showingContextPage =
    !showingConflicts &&
    !showingNewArtifact &&
    showContext &&
    Boolean(session.threadId) &&
    !showSettings &&
    !showingUsage &&
    !showingHub &&
    editingProject === undefined;

  const showingChanges =
    !showingConflicts &&
    !showingNewArtifact &&
    showChanges &&
    changes.length > 0 &&
    Boolean(session.threadId) &&
    !showSettings &&
    !showingUsage &&
    !showingHub &&
    editingProject === undefined;

  // Tabs sit over the thread; settings, usage and project editing cover them like everything else.
  const showingThreadArea =
    Boolean(project) &&
    !showSettings &&
    !showingUsage &&
    !showingHub &&
    editingProject === undefined;

  const activeTool = toolTabs.find(t => t.id === activeTabId);
  const showingTool = showingThreadArea && Boolean(activeTool);
  const activeArtifact = artifactTabs.tabs.find(t => t.id === activeTabId);
  const activeFile = fileTabs.tabs.find(t => t.id === activeTabId);
  const activeCommand = commandTabs.tabs.find(t => t.id === activeTabId);
  const activeBrowser = browserTabs.tabs.find(t => t.id === activeTabId);

  const showingArtifact =
    showingThreadArea &&
    Boolean(activeArtifact || activeFile || activeCommand || activeBrowser);

  // A tab other than the conversation is in front, covering it.
  const showingTab = showingTool || showingArtifact;
  const showingProjectPage =
    editingProject !== undefined ||
    showSettings ||
    showingUsage ||
    showingHub ||
    showingConflicts ||
    showingNewArtifact ||
    showingContextPage ||
    showingChanges;

  const canAttach = ready && !showingProjectPage && !showingTab;

  const inbox = inboxCounts(inboxItems(automations, workspace, memory.pending));

  const openHub = (next: HubView) => {
    setShowSettings(false);
    setShowUsage(false);
    setEditor(undefined);
    setHub(next);
  };

  // From the Inbox or an automation to one of its runs.
  const openRunThread = (id: string) => {
    // Opening another thread leaves the page on its own. Leaving it first would add the old thread to history between
    // the page and the run, so Back would land there instead of on the page.
    if (id === session?.threadId) setHub(null);
    void host.openThread(id);
  };

  // Settings overlays the current view, so closing it returns to where the user was.
  const openSettings = (tab?: SettingsTabId) => {
    if (tab) setSettingsTab(tab);
    setShowUsage(false);
    setRailPage('settings');
    setShowSettings(true);
  };

  // Opens on what needs the user, if anything does.
  const openMemory = () => {
    setShowUsage(false);
    if (railPage !== 'memory' || !showSettings)
      setMemoryView(memory.pending.length ? 'pending' : memoryView);
    setRailPage('memory');
    setShowSettings(true);
  };

  const showingMemory = showSettings && railPage === 'memory';
  const showingFactory = showSettings && railPage === 'factory' && factoryOn;

  // Factory opens on the project in front: the open thread's, unless the user picked another in Factory.
  const openFactory = (next?: FactoryLocation) => {
    setShowUsage(false);
    setHub(null);
    setEditor(undefined);
    setFactoryAt(
      next ??
        (factoryAt && showingFactory
          ? factoryAt
          : {
              projectId: session?.projectId ?? factoryLoc.projectId,
              at: {page: 'inbox'},
            }),
    );

    setRailPage('factory');
    setShowSettings(true);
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

  const newThread = () => {
    setShowUsage(false);
    // On the branch or worktree the user is on now: the open thread's checkout, or the draft's.
    if (project) void host.newThread(project.id, placeWorktreeId ?? undefined);
  };

  const openProject = (next: Project | null, tab: ProjectTabId = 'general') => {
    setShowSettings(false);
    setShowUsage(false);
    setEditor({projectId: next?.id ?? null, tab});
  };

  const closeProject = () => setEditor(undefined);

  /** Opens the conflicts page for a checkout, going to it first (its latest thread, or a new one) if it isn't in view. */
  const openConflicts = (target: {
    projectId: string;
    worktreeId: string | null;
  }) => {
    setShowSettings(false);
    setShowUsage(false);
    setEditor(undefined);
    setShowChanges(false);
    setShowContext(false);
    setActiveTabId(null);
    setConflictsFor(placeKey(target.projectId, target.worktreeId));
    const here =
      project?.id === target.projectId && placeWorktreeId === target.worktreeId;

    if (here) {
      void conflicts.reload();

      return;
    }

    const latest = workspace.threads.find(
      t =>
        t.projectId === target.projectId &&
        (t.worktreeId ?? null) === target.worktreeId &&
        !t.archivedAt,
    );

    if (latest) void host.openThread(latest.id);
    else void host.newThread(target.projectId, target.worktreeId ?? undefined);
  };

  const selectProjectTab = (tab: ProjectTabId) => {
    if (editor) setEditor({...editor, tab});
  };

  const editProject = () => project && openProject(project);
  const hasItems = transcript.items.length > 0;
  const worktreeId = placeWorktreeId;
  const place = project ? checkoutPlace : null;

  const selectTab = (id: string | null) => {
    if (id) lastToolTab.current = id;
    setActiveTabId(id);
  };

  const openTerminalTab = async (folderIndex?: number) => {
    if (!place || !local) return;

    try {
      selectTab((await local.openTerminalTab(place, folderIndex)).id);
    } catch (err) {
      console.error(err);
    }
  };

  /** The terminal last in front, or the first one, or a new one when the checkout has none. */
  const showTerminal = () => {
    const terminals = toolTabs.filter(t => t.kind === 'terminal');
    const tab =
      terminals.find(t => t.id === lastToolTab.current) ?? terminals[0];

    if (tab) selectTab(tab.id);
    else void openTerminalTab();
  };

  /** Runs a command in a new terminal tab of the checkout in view, and brings the tab to the front. */
  const runInTerminal = async (command: string) => {
    if (!place || !local) return;

    try {
      const tab = await local.openTerminalTab(place);
      selectTab(tab.id);
      await local.terminalWrite(tab.id, `${command}\r`);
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

  onPanelShortcut.current = e => {
    const action = panelShortcut(e, navigator.platform.startsWith('Mac'));
    if (!action || !showingThreadArea) return;
    e.preventDefault();
    e.stopPropagation();
    if (action === 'toggle') return setPanelOpen(open => !open);
    const tab = action === 'search' ? 'files' : action;

    // A tab's shortcut closes the panel when that tab is already in front, as in an editor.
    if (action !== 'search' && panelOpen && panelTab === tab)
      return setPanelOpen(false);
    setPanelOpen(true);
    setPanelTab(tab);
    if (action === 'search') setFileSearch(n => n + 1);
  };

  toggleTerminal.current = () => {
    if (!showingThreadArea || !local) return;
    if (showingTool) selectTab(null);
    else showTerminal();
  };

  closeKey.current = () => {
    if (showingTab) selectTab(null);
    else if (showingNewArtifact) setShowNewArtifactState(false);
    else if (showingChanges) setShowChanges(false);
    else window.close();
  };

  /**
   * From the sidebar: goes to a checkout (its latest thread, or a new one there) and opens the artefacts page there.
   */
  const openArtifactsAt = async (target: {
    projectId: string;
    worktreeId: string | null;
  }) => {
    if (!local) return;
    setShowSettings(false);
    setShowUsage(false);
    setEditor(undefined);
    setShowChanges(false);
    setShowContext(false);

    try {
      const here =
        project?.id === target.projectId &&
        placeWorktreeId === target.worktreeId;

      setShowNewArtifact(true);
      if (here) return;
      artifactsAfterSwitch.current = target.projectId;
      const latest = workspace.threads.find(
        t =>
          t.projectId === target.projectId &&
          (t.worktreeId ?? null) === target.worktreeId &&
          !t.archivedAt,
      );

      if (latest) await host.openThread(latest.id);
      else
        await host.newThread(target.projectId, target.worktreeId ?? undefined);
    } catch (err) {
      artifactsAfterSwitch.current = null;
      console.error(err);
    }
  };

  const closeTab = (id: string) => {
    // The neighbour to the left takes its place, or the conversation when it was the first.
    if (id === activeTabId) {
      const order = [
        ...artifactTabs.tabs.map(t => t.id),
        ...fileTabs.tabs.map(t => t.id),
        ...commandTabs.tabs.map(t => t.id),
        ...browserTabs.tabs.map(t => t.id),
        ...toolTabs.map(t => t.id),
      ];

      selectTab(order[order.indexOf(id) - 1] ?? null);
    }

    if (isBrowserTabId(id)) browserTabs.close(id);
    else if (isArtifactTabId(id)) artifactTabs.close(id);
    else if (isFileTabId(id)) fileTabs.close(id);
    else if (isCommandTabId(id)) commandTabs.close(id);
    else if (place && local)
      void local
        .closeTab(place, id)
        .catch((err: unknown) => console.error(err));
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
            jobs={placeGitJobs}
            threads={placeThreads}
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
            held={placeGitJobs.length > 0}
            onAction={(id, action) => void actOnQueued(id, action)}
          />
          <ChangesBar
            // A commit queued behind one thread's run mustn't go off in another thread.
            key={session.threadId ?? 'new'}
            changes={changes}
            diffs={diffs}
            git={git}
            running={transcript.running}
            onOpen={() => setShowChanges(true)}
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
                setShowContext(true);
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
            worktreeId={worktreeId}
            placement={placement}
            // Only a blank thread can still change where it runs.
            placements={session.threadId ? undefined : workspace.placements}
            onPlacement={p => void host.newThread(project.id, undefined, p)}
            onOpenTerminal={
              local && placement === 'local' ? showTerminal : undefined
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
    if (dir)
      setReveal(prev => ({key: explorerKey, path: dir, n: (prev?.n ?? 0) + 1}));
  };

  // Leaves overlays and pages so whatever the palette opens is what's in front.
  const toThread = () => {
    setShowSettings(false);
    setShowUsage(false);
    setEditor(undefined);
    setShowChanges(false);
    setShowContext(false);
  };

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
              setActiveTabId(null);
              setShowChanges(true);
            }
          : undefined,
      toggleTerminal:
        project && local ? () => toggleTerminal.current() : undefined,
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
      factory: factoryOn
        ? factoryCommands({
            view: factory,
            at: showingFactory
              ? factoryLoc
              : {
                  projectId: project?.id ?? factoryLoc.projectId,
                  at: {page: 'inbox'},
                },
            open: showingFactory,
            projectName: id => workspace?.projects.find(p => p.id === id)?.name,
            go: openFactory,
            openThread: id => {
              toThread();
              void host.openThread(id);
            },
          })
        : undefined,
    });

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
            settingsTab={
              showSettings && !showingMemory && !showingFactory
                ? settingsTab
                : null
            }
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
            factory={
              showingFactory
                ? (workspace?.projects.find(
                    p => p.id === factoryLoc.projectId,
                  ) ?? null)
                : undefined
            }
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
                          close: () => setConflictsFor(null),
                        }
                      : showingNewArtifact
                        ? {
                            label: 'New artefact',
                            icon: <LayersIcon size={14} className="shrink-0" />,
                            close: () => setShowNewArtifact(false),
                          }
                        : showingContextPage
                          ? {
                              label: 'Context',
                              icon: (
                                <GaugeIcon size={14} className="shrink-0" />
                              ),
                              close: () => setShowContext(false),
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
                                close: () => setShowChanges(false),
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
                  onNewArtifact={() => setShowNewArtifact(true)}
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
              !showSettings &&
              !showingUsage &&
              !showingHub &&
              !editingProject &&
              session.pricing &&
              transcript.steps.length > 0
                ? totalCost(transcript.steps, session.pricing)
                : undefined
            }
            onShowCost={() => {
              threadContext.selectFromEnd(0);
              setShowContext(true);
            }}
            onNewThread={newThread}
          />
        </WindowBar>
        {/* Sidebar and page are one card on the floor: rounded on the outside, split only by the sidebar's hairline. Each
        half has the card's edge shadow, clipped off on the side where they meet so the seam doesn't stack three lines. */}
        <div className="flex min-h-0 flex-1 [background:var(--color-floor)]">
          <AppRail
            view={
              showSettings
                ? railPage === 'factory' && !factoryOn
                  ? 'settings'
                  : railPage
                : 'chat'
            }
            onChat={() => {
              // Back to the conversation from any page shown over it.
              setShowSettings(false);
              setShowUsage(false);
              setHub(null);
              setEditor(undefined);
            }}
            onFactory={factoryOn ? () => openFactory() : undefined}
            factoryBadge={factoryWaiting}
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
              settingsTab={
                showSettings && !showingMemory && !showingFactory
                  ? settingsTab
                  : null
              }
              onSettingsTab={tab => {
                setSettingsProvider(null);
                setSettingsTab(tab);
              }}
              pageNav={
                showingMemory ? (
                  <MemoryNav
                    data={memory}
                    view={memoryView}
                    onView={setMemoryView}
                  />
                ) : showingFactory ? (
                  <FactoryNav
                    projects={workspace?.projects ?? []}
                    view={factory}
                    folder={factoryFolder}
                    at={factoryLoc}
                    onGo={setFactoryAt}
                  />
                ) : null
              }
              onCloseSettings={() => setShowSettings(false)}
              projectTab={editingProject ? projectTab : null}
              projectName={editingProject?.name ?? ''}
              onProjectTab={selectProjectTab}
              onCloseProject={closeProject}
              usage={
                <UsageCard
                  entries={usage.entries}
                  active={showingUsage}
                  onOpen={() => {
                    // The card toggles: open the page, or fold it back to where the user was.
                    if (!showingUsage) {
                      setShowSettings(false);
                      setEditor(undefined);
                    }

                    setShowUsage(!showingUsage);
                  }}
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
                setShowUsage(false);
                setHub(null);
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
                          onSelect={path =>
                            document
                              .getElementById(anchor(path))
                              ?.scrollIntoView({block: 'start'})
                          }
                        />
                      ),
                      onClose: () => setShowChanges(false),
                    }
                  : showingChanges &&
                      reviewMode === 'review' &&
                      reviewState.findings
                    ? {
                        files: (
                          <ReviewNav
                            review={reviewState}
                            paths={changes.map(c => c.path)}
                            onSelect={path =>
                              document
                                .getElementById(anchor(path))
                                ?.scrollIntoView({block: 'start'})
                            }
                          />
                        ),
                        onClose: () => setShowChanges(false),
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
                      onClose: () => setShowContext(false),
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
                      {showingFactory ? (
                        <FactoryPages
                          at={factoryLoc}
                          onGo={setFactoryAt}
                          view={factory}
                          folder={factoryFolder}
                          projects={workspace?.projects ?? []}
                          models={settings?.models ?? []}
                          defaultModelId={settings?.defaultModelId ?? null}
                          onOpenThread={id => {
                            setShowSettings(false);
                            void host.openThread(id);
                          }}
                        />
                      ) : showingMemory ? (
                        <MemoryPage
                          data={memory}
                          view={memoryView}
                          onView={setMemoryView}
                          threads={workspace.threads}
                          settings={settings}
                          onSave={async update => {
                            setSettings(await host.updateSettings(update));
                          }}
                          onOpenThread={id => {
                            setShowSettings(false);
                            void host.openThread(id);
                          }}
                        />
                      ) : showSettings ? (
                        <SettingsPage
                          settings={settings}
                          tab={settingsTab}
                          provider={settingsProvider}
                          onProvider={setSettingsProvider}
                          onClose={() => setShowSettings(false)}
                          onSave={async update => {
                            setSettings(await host.updateSettings(update));
                          }}
                          onCredentials={{
                            add: async input =>
                              void setSettings(await host.addCredential(input)),
                            update: async (id, update) =>
                              void setSettings(
                                await host.updateCredential(id, update),
                              ),
                            remove: async id =>
                              void setSettings(await host.removeCredential(id)),
                            test: async id =>
                              void setSettings(await host.testCredential(id)),
                          }}
                          onModels={{
                            add: async inputs =>
                              void setSettings(await host.addModels(inputs)),
                            update: async (id, update) =>
                              void setSettings(
                                await host.updateModel(id, update),
                              ),
                            remove: async id =>
                              void setSettings(await host.removeModel(id)),
                          }}
                        />
                      ) : showingUsage ? (
                        <UsagePage
                          entries={usage.entries}
                          error={usage.error}
                          workspace={workspace}
                          onOpenThread={id => {
                            setShowUsage(false);
                            void host.openThread(id);
                          }}
                        />
                      ) : hubPage ? (
                        <McpIconsContext.Provider value={mcpIcons}>
                          <HubPages
                            hub={hubPage}
                            onHub={openHub}
                            view={automations}
                            workspace={workspace}
                            settings={settings}
                            memory={memory}
                            onOpenThread={openRunThread}
                            onOpenMemory={openMemory}
                          />
                        </McpIconsContext.Provider>
                      ) : showingConflicts ? (
                        <ConflictsPage
                          conflicts={conflicts}
                          running={transcript.running}
                          onAskAgent={() => {
                            void send(RESOLVE_MESSAGE, []);
                            setConflictsFor(null);
                          }}
                          onClose={() => setConflictsFor(null)}
                        />
                      ) : showingNewArtifact ? (
                        <NewArtifactPage
                          openTabs={[
                            ...browserTabs.tabs.map(t => ({
                              id: t.id,
                              title: browserTitle(t),
                              kind: 'browser' as const,
                            })),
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
                          ]}
                          onOpenTab={id => {
                            setShowNewArtifact(false);
                            setActiveTabId(id);
                          }}
                          folders={
                            project?.sources
                              .filter(a => a.kind === 'folder')
                              .map(a => a.name) ?? []
                          }
                          artifacts={[...artifacts.byGroup.values()].map(a => {
                            const v = versionAt(a, null);

                            return {
                              group: a.group,
                              title: v.title,
                              kind: v.kind,
                              versions: a.versions.length,
                            };
                          })}
                          onNewTerminal={
                            local
                              ? i => {
                                  setShowNewArtifact(false);
                                  void openTerminalTab(i);
                                }
                              : undefined
                          }
                          onNewBrowser={
                            local && threadId
                              ? () => {
                                  setShowNewArtifact(false);
                                  void browserTabs
                                    .open()
                                    .then(id => id && setActiveTabId(id))
                                    .catch((err: unknown) =>
                                      console.error(err),
                                    );
                                }
                              : undefined
                          }
                          onOpenExplorer={
                            threadId && placement !== 'cloud'
                              ? () => {
                                  setShowNewArtifact(false);
                                  showFiles();
                                }
                              : undefined
                          }
                          onOpenArtifact={group => {
                            setShowNewArtifact(false);
                            // An open tab comes to the front as it was; otherwise it opens on the newest version.
                            const open = artifactTabs.tabs.find(
                              t => t.group === group,
                            );

                            setActiveTabId(
                              open?.id ??
                                openArtifactTab({group, n: null, page: 0}),
                            );
                          }}
                        />
                      ) : showingChanges ? (
                        <ChangesPage
                          diffs={diffs}
                          changes={changes}
                          review={reviewState}
                          mode={reviewMode}
                          onMode={setReviewMode}
                          running={transcript.running}
                          git={git}
                          onAskAgent={({text, intent}) => {
                            void send(text, [], intent);
                            if (intent.kind === 'commit')
                              setAgentCommitAsked(true);
                            setShowChanges(false);
                          }}
                          onSend={summary => {
                            void send(formatReview(review, summary), []);
                            reviewState.clearComments();
                            setShowChanges(false);
                          }}
                        />
                      ) : showingContextPage ? (
                        <ContextPage
                          context={threadContext.context}
                          error={threadContext.error}
                          turn={threadContext.turns[threadContext.selected]}
                          usageIndex={
                            // Usage is recorded per started turn; align from the end in case early turns predate it.
                            threadContext.selected +
                            ((threadContext.context?.usage.length ?? 0) -
                              threadContext.turns.length)
                          }
                        />
                      ) : showingProjectPage ? (
                        <ProjectPage
                          key={editingProject?.id ?? 'new'}
                          project={editingProject ?? undefined}
                          threads={
                            editingProject
                              ? // Automation runs aren't project threads until forked; they live in the Inbox.
                                workspace.threads.filter(
                                  t =>
                                    t.projectId === editingProject.id &&
                                    !t.automationId,
                                )
                              : []
                          }
                          tab={projectTab}
                          onClose={closeProject}
                        />
                      ) : !project ? (
                        <Welcome onCreateProject={() => openProject(null)} />
                      ) : session.error && !hasItems ? (
                        <StartError
                          error={session.error}
                          source={session.errorSource}
                          card={
                            session.errorSource === 'settings' &&
                            isAuthError(session.error) ? (
                              <KeyFixContext.Provider
                                value={
                                  keyFix && {
                                    ...keyFix,
                                    save: async (apiKey: string) =>
                                      setSettings(
                                        await host.testModelKey(
                                          threadModel!.id,
                                          apiKey,
                                        ),
                                      ),
                                  }
                                }
                              >
                                <KeyErrorCard
                                  text={session.error}
                                  offer
                                  resends={false}
                                />
                              </KeyFixContext.Provider>
                            ) : undefined
                          }
                          onOpenSettings={() =>
                            openSettings(
                              session.errorSource === 'cloud'
                                ? 'cloud'
                                : 'models',
                            )
                          }
                          onEditProject={editProject}
                        />
                      ) : !hasItems &&
                        !session.threadId &&
                        placement === 'cloud' &&
                        !project.cloud ? (
                        <CloudSetup
                          key={project.id}
                          project={project}
                          connected={workspace.placements.includes('cloud')}
                          onOpenSettings={() => openSettings('cloud')}
                        />
                      ) : !hasItems ? (
                        <McpIconsContext.Provider value={mcpIcons}>
                          <NewThread
                            project={project}
                            projects={workspace.projects}
                            onProject={id => {
                              if (id !== project.id) void host.newThread(id);
                            }}
                            onNewProject={() => openProject(null)}
                            composer={composer(true)}
                            threads={workspace.threads}
                            onOpenThread={id => void host.openThread(id)}
                            onOpenMcpSettings={() => openSettings('mcp')}
                          />
                        </McpIconsContext.Provider>
                      ) : (
                        <McpIconsContext.Provider value={mcpIcons}>
                          <LiveTranscriptView
                            store={transcriptStore}
                            threadId={session.threadId}
                            pricing={session.pricing}
                            onShowCost={turnsAfter => {
                              threadContext.selectFromEnd(turnsAfter);
                              setShowContext(true);
                            }}
                            onFork={
                              session.threadId
                                ? turns => void fork(turns)
                                : undefined
                            }
                            onResume={() =>
                              void send(RESUME_MESSAGE, [], {kind: 'resume'})
                            }
                            onContinue={() =>
                              void send(CONTINUE_MESSAGE, [], {
                                kind: 'resume',
                                after: 'stopped',
                              })
                            }
                            onRetry={() =>
                              void send(RETRY_MESSAGE, [], {
                                kind: 'resume',
                                after: 'failed',
                              })
                            }
                            onCondense={() =>
                              void send(CONDENSE_MESSAGE, [], {
                                kind: 'resume',
                                after: 'context-full',
                              })
                            }
                            keyFix={keyFix}
                            onEditWorkingWords={() => openSettings('editor')}
                            onAnswer={answer}
                            header={
                              session.threadId && thread?.automationId ? (
                                <StartedBy
                                  threadId={session.threadId}
                                  automationId={thread.automationId}
                                  view={automations}
                                  onOpen={id =>
                                    openHub({page: 'automation', id})
                                  }
                                />
                              ) : session.threadId && thread?.imported ? (
                                <ImportedBanner
                                  key={session.threadId}
                                  threadId={session.threadId}
                                  imported={thread.imported}
                                  settings={settings}
                                  modelId={session.modelId}
                                />
                              ) : undefined
                            }
                          />
                        </McpIconsContext.Provider>
                      )}
                    </main>
                  </BackdropHostContext.Provider>

                  {peekBrowser &&
                    !showingProjectPage &&
                    project &&
                    hasItems && (
                      // Lined up with the composer's right edge, just above it.
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 overflow-hidden [scrollbar-gutter:stable]">
                        <div className="mx-auto flex w-full max-w-(--content-width) justify-end px-6 pt-4 pb-2">
                          <BrowserPeek
                            tab={peekBrowser}
                            onOpen={() => selectTab(peekBrowser.id)}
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
                        // Saving a key here only fixes the session; there's no failed message to send again.
                        <KeyFixContext.Provider
                          value={
                            keyFix && {
                              ...keyFix,
                              save: async (apiKey: string) =>
                                setSettings(
                                  await host.testModelKey(
                                    threadModel!.id,
                                    apiKey,
                                  ),
                                ),
                            }
                          }
                        >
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
                  activeId={activeTool?.id ?? null}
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
                    const active = showingArtifact && t.id === activeTabId;

                    return (
                      a && (
                        <div
                          key={t.id}
                          className={cn(
                            'absolute inset-0',
                            !active && 'hidden',
                          )}
                        >
                          <ArtifactView
                            artifact={a}
                            at={t}
                            active={active}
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
                    const active = showingArtifact && t.id === activeTabId;

                    return (
                      <div
                        key={t.id}
                        className={cn('absolute inset-0', !active && 'hidden')}
                      >
                        <FileView
                          tab={t}
                          at={gitAt}
                          active={active}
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
                    const active = showingArtifact && t.id === activeTabId;

                    return (
                      <div
                        key={t.id}
                        className={cn('absolute inset-0', !active && 'hidden')}
                      >
                        <CommandView
                          tab={t}
                          call={commandCalls.get(t.callId)}
                          active={active}
                          onBack={() => selectTab(null)}
                          onClose={() => closeTab(t.id)}
                        />
                      </div>
                    );
                  })}
                  {browserTabs.tabs.map(t => {
                    const active = showingArtifact && t.id === activeTabId;

                    return (
                      <div
                        key={t.id}
                        className={cn('absolute inset-0', !active && 'hidden')}
                      >
                        <BrowserView
                          tab={t}
                          active={active}
                          aside={
                            browserAsk &&
                            !(
                              browserAsk.kind === 'done' &&
                              browserAsk.id === hiddenAsk
                            ) && (
                              <AgentPanel
                                ask={browserAsk}
                                onAnswer={answer}
                                onOpenChat={() => selectTab(null)}
                                onDismiss={() =>
                                  browserAsk.kind === 'done' &&
                                  setHiddenAsk(browserAsk.id)
                                }
                              />
                            )
                          }
                          onBack={() => selectTab(null)}
                          // Opened from the peek while the agent still works there, X folds it back into the
                          // peek rather than closing the page out from under the agent.
                          onClose={() =>
                            t.id === peekBrowser?.id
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
                      reveal={reveal?.key === explorerKey ? reveal : null}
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
                      onOpen={path => {
                        setReviewMode('files');
                        setShowChanges(true);
                        // The page's file cards are drawn on the next frame.
                        requestAnimationFrame(() =>
                          document
                            .getElementById(anchor(path))
                            ?.scrollIntoView({block: 'start'}),
                        );
                      }}
                      onOpenFile={(path, stage) =>
                        setActiveTabId(openFileTab(path, stage))
                      }
                      onViewAll={() => setShowChanges(true)}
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
