import type {LocalApi} from '@n8n-loop/protocol/host-api/ipc';
import {useCallback, useMemo, useRef, useState} from 'react';

import {
  type Artifacts,
  type CommandCall,
  isArtifactTabId,
  isCommandTabId,
  isFileTabId,
  useArtifactTabs,
  useCommandTabs,
  useFileTabs,
} from '@/features/artifacts';
import {agentAsk, browsingNow} from '@/features/browser/agent-panel';
import {isBrowserTabId, useBrowserTabs} from '@/features/browser/browser-view';
import {usePlaceTabs} from '@/features/tabs';
import {commandInput, commandState, type Item} from '@/features/transcript';

interface Options {
  threadId: string | null;
  /** What the file tree, file tabs and terminals are kept by: the thread, or the project on a new thread's page. */
  explorerKey: string | null;
  place: {projectId: string; worktreeId: string | null} | null;
  projectId: string | null;
  worktreeId: string | null;
  artifacts: Artifacts;
  items: Item[];
  running: boolean;
  local: LocalApi | undefined;
  /** The tab in front, or null for the thread's page. */
  activeTabId: string | null;
  setActiveTabId(id: string | null): void;
}

/**
 * The tabs over the thread: its artifacts, project files, commands' output and browser pages, and the tool tabs
 * (terminals) it opened in its checkout. Which one is in front lives with the rest of the view.
 */
export function useThreadTabs({
  threadId,
  explorerKey,
  place,
  projectId,
  worktreeId,
  artifacts,
  items,
  running,
  local,
  activeTabId,
  setActiveTabId,
}: Options) {
  const artifactTabs = useArtifactTabs(threadId, artifacts);
  // Project files the user opened, from the transcript, the file tree or the palette.
  const fileTabs = useFileTabs(explorerKey);
  const openFileTab = fileTabs.open;
  // Commands' output the user opened full size from the transcript.
  const commandTabs = useCommandTabs(threadId);
  // The tool tab last in front, which Ctrl+` returns to.
  const lastToolTab = useRef<string | null>(null);
  // The checkout's tabs are kept by the host for every thread there; this thread shows the ones it opened.
  const placeTabs = usePlaceTabs(projectId, worktreeId);
  const toolTabs = useMemo(
    () => placeTabs.filter(t => t.owner === explorerKey),
    [placeTabs, explorerKey],
  );

  // What each open command tab shows: its call as the transcript has it now, live while it runs.
  const commandCalls = useMemo(() => {
    const calls = new Map<string, CommandCall>();
    if (commandTabs.tabs.length === 0) return calls;
    const wanted = new Set(commandTabs.tabs.map(t => t.callId));

    for (const item of items) {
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
  }, [commandTabs.tabs, items]);

  // A file or folder the file tree was asked to show, for the tree it was asked in.
  const [reveal, setReveal] = useState<{
    key: string | null;
    path: string;
    n: number;
  } | null>(null);

  /** Shows a project path ("folder-name/rest") in the file tree. */
  const revealPath = useCallback(
    (path: string) =>
      setReveal(prev => ({key: explorerKey, path, n: (prev?.n ?? 0) + 1})),
    [explorerKey],
  );

  /** Opens a project file ("folder-name/rest") in its tab and shows it in the file tree; returns the tab's id. */
  const openProjectFile = useCallback(
    (path: string): string => {
      revealPath(path);

      return openFileTab(path);
    },
    [revealPath, openFileTab],
  );

  // Built-in browser tabs, opened by the user or when the agent opens a page. The agent's pages don't take the
  // front: the chat stays put and its peek shows what the agent is doing, opening the tab when the user clicks it.
  // The browser tab the agent last acted in, which the chat's peek opens.
  const [agentBrowserId, setAgentBrowserId] = useState<string | null>(null);
  const browserTabs = useBrowserTabs(threadId, setAgentBrowserId);

  // What the agent needs from the user, shown beside a browser page so they can act without leaving it.
  const browserAsk = useMemo(() => agentAsk(items, running), [items, running]);

  // While the agent works in the browser and the chat is in front, a peek over the chat opens its page.
  const peekBrowser = browsingNow(items, running)
    ? (browserTabs.tabs.find(t => t.id === agentBrowserId) ??
      browserTabs.tabs.at(-1))
    : undefined;

  /** Whether a tab of the current thread is still open; another thread's tabs are checked once it's shown. */
  const tabOpen = (tab: string) =>
    browserTabs.tabs.some(t => t.id === tab) ||
    artifactTabs.tabs.some(t => t.id === tab) ||
    fileTabs.tabs.some(t => t.id === tab) ||
    commandTabs.tabs.some(t => t.id === tab) ||
    toolTabs.some(t => t.id === tab);

  const selectTab = (id: string | null) => {
    if (id) lastToolTab.current = id;
    setActiveTabId(id);
  };

  const openTerminalTab = async (folderIndex?: number) => {
    if (!place || !local) return;

    try {
      if (!explorerKey) return;
      selectTab(
        (await local.openTerminalTab(place, explorerKey, folderIndex)).id,
      );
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

  /** Hands what was open under one key (a new thread's page) to another (the thread it started): files and terminals. */
  const adopt = (from: string, to: string) => {
    fileTabs.adopt(from, to);
    if (place && local)
      void local
        .adoptTabs(place, from, to)
        .catch((err: unknown) => console.error(err));
  };

  return {
    adopt,
    artifactTabs,
    fileTabs,
    commandTabs,
    browserTabs,
    toolTabs,
    commandCalls,
    browserAsk,
    peekBrowser,
    reveal,
    revealPath,
    openProjectFile,
    tabOpen,
    selectTab,
    openTerminalTab,
    showTerminal,
    closeTab,
    /** The tab in front, by what it shows. */
    active: {
      tool: toolTabs.find(t => t.id === activeTabId),
      artifact: artifactTabs.tabs.find(t => t.id === activeTabId),
      file: fileTabs.tabs.find(t => t.id === activeTabId),
      command: commandTabs.tabs.find(t => t.id === activeTabId),
      browser: browserTabs.tabs.find(t => t.id === activeTabId),
    },
  };
}

export type ThreadTabs = ReturnType<typeof useThreadTabs>;
