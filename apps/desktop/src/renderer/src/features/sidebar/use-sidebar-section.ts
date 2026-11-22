import type {Workspace} from '@n8n-loop/protocol/host-api/types';
import {useCallback, useEffect, useState} from 'react';

import {returnToProject} from '@/lib/places';

const SECTION_KEY = 'rokura.sidebarSection';

/** What the project column shows: Home (recent threads everywhere) or one project's threads. */
export type ColumnSection =
  | {kind: 'home'}
  | {kind: 'project'; projectId: string};

function loadHome(): boolean {
  try {
    return localStorage.getItem(SECTION_KEY) === 'home';
  } catch {
    return false;
  }
}

/**
 * The rail's selection, which the project column follows. A project is picked on the rail, or by opening one of its
 * threads anywhere else (the palette, a notification, the Inbox): the column follows the open project, so it always
 * lists the thread in view. Home stays put until a project is picked on the rail, even as its threads are opened from
 * it. Which of the two was last shown survives a reload.
 *
 * `automations` is set while the column belongs to Automations: it was opened from the rail or an automation's page, and
 * a run's thread opened from there keeps it. Picking Home or a project on the rail, or opening a thread that isn't a
 * run, gives the column back.
 *
 * `bots` is the same for Bots: set from the rail or a bot's page, and whenever a bot's conversation opens, given back
 * when another thread opens. A bot's conversation is any thread in one of `botProjectIds`.
 */
export function useSidebarSection(
  workspace: Workspace | null,
  botProjectIds: ReadonlySet<string> = new Set(),
) {
  const [home, setHome] = useState(loadHome);
  const activeProjectId = workspace?.activeProjectId ?? null;
  const [projectId, setProjectId] = useState<string | null>(activeProjectId);
  const [automations, setAutomations] = useState(false);
  const [bots, setBots] = useState(false);

  const activeThreadId = workspace?.activeThreadId ?? null;
  const activeThread = activeThreadId
    ? workspace?.threads.find(t => t.id === activeThreadId)
    : undefined;

  const activeIsRun = Boolean(activeThread?.automationId);
  const activeIsBot = Boolean(
    activeThread && botProjectIds.has(activeThread.projectId),
  );

  useEffect(() => {
    if (activeThreadId && !activeIsRun) setAutomations(false);
  }, [activeThreadId, activeIsRun]);

  // A bot's conversation opened from anywhere (the palette, the Inbox, a reload) shows the Bots column, since its
  // place isn't a project the column lists; any other thread gives the column back.
  useEffect(() => {
    if (activeThreadId) setBots(activeIsBot);
  }, [activeThreadId, activeIsBot]);

  // The column follows the open project. A page over the thread (Inbox, Settings) clears it for a moment; the column
  // keeps the last one rather than going blank. A bot's place isn't a project the column lists, so it doesn't follow.
  useEffect(() => {
    if (activeProjectId && !botProjectIds.has(activeProjectId))
      setProjectId(activeProjectId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId]);

  // A deleted project falls back to the first one left.
  const projects = workspace?.projects;
  const shownId =
    projectId &&
    !botProjectIds.has(projectId) &&
    projects?.some(p => p.id === projectId)
      ? projectId
      : (projects?.find(p => !botProjectIds.has(p.id))?.id ?? null);

  const save = (next: boolean) => {
    setHome(next);

    try {
      localStorage.setItem(SECTION_KEY, next ? 'home' : 'project');
    } catch {
      // Without storage the column opens on the project after a reload.
    }
  };

  const threads = workspace?.threads;

  /** Shows the project and goes back to it as it was left: its last place, at its last thread. */
  const openProject = useCallback(
    (id: string) => {
      save(false);
      setAutomations(false);
      setBots(false);
      setProjectId(id);
      if (threads) void returnToProject(threads, id);
    },
    [threads],
  );

  const openHome = useCallback(() => {
    save(true);
    setAutomations(false);
    setBots(false);
  }, []);

  const openAutomations = useCallback(() => {
    setAutomations(true);
    setBots(false);
  }, []);

  const openBots = useCallback(() => {
    setBots(true);
    setAutomations(false);
  }, []);

  // With no project yet, Home is all there is.
  const section: ColumnSection =
    home || !shownId ? {kind: 'home'} : {kind: 'project', projectId: shownId};

  return {
    section,
    automations,
    bots,
    openHome,
    openProject,
    openAutomations,
    openBots,
  } as const;
}
