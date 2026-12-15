import type {
  VoiceAppBridge,
  VoiceBotInfo,
  VoiceModelInfo,
  VoicePanelTab,
  VoiceProjectInfo,
  VoiceSettingsTab,
  VoiceThreadInfo,
  VoiceToolResult,
} from './voice-types';

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function scoreMatch(candidate: string, query: string): number {
  const c = norm(candidate);
  const q = norm(query);
  if (!q || !c) return 0;
  if (c === q) return 100;
  if (c.startsWith(q)) return 85;
  if (c.includes(q)) return 70;
  const qTokens = q.split(' ').filter(Boolean);
  if (qTokens.length === 0) return 0;
  let hits = 0;

  for (const tok of qTokens) {
    if (c.includes(tok)) hits++;
  }

  if (hits === 0) return 0;

  return Math.round((hits / qTokens.length) * 60);
}

export function findBestByName<T>(
  items: readonly T[],
  query: string,
  getId: (item: T) => string,
  getLabel: (item: T) => string,
): T | undefined {
  const trimmed = query.trim();
  if (!trimmed) return undefined;
  const exactId = items.find(i => getId(i) === trimmed);
  if (exactId) return exactId;

  let best: T | undefined;
  let bestScore = 0;

  for (const item of items) {
    const score = Math.max(
      scoreMatch(getLabel(item), trimmed),
      scoreMatch(getId(item), trimmed),
    );

    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }

  return bestScore >= 30 ? best : undefined;
}

function findThread(
  threads: readonly VoiceThreadInfo[],
  threadId?: string,
  query?: string,
): VoiceThreadInfo | undefined {
  if (threadId) {
    const byId = threads.find(t => t.id === threadId);
    if (byId) return byId;
  }

  if (query) {
    return findBestByName(
      threads,
      query,
      t => t.id,
      t => t.title,
    );
  }

  return undefined;
}

function findProject(
  projects: readonly VoiceProjectInfo[],
  query?: string,
): VoiceProjectInfo | undefined {
  if (!query) return undefined;

  return findBestByName(
    projects,
    query,
    p => p.id,
    p => p.name,
  );
}

function findBot(
  bots: readonly VoiceBotInfo[],
  query: string,
): VoiceBotInfo | undefined {
  return findBestByName(
    bots,
    query,
    b => b.id,
    b => b.name,
  );
}

function findModel(
  models: readonly VoiceModelInfo[],
  query: string,
): VoiceModelInfo | undefined {
  return findBestByName(
    models,
    query,
    m => m.id,
    m => m.name,
  );
}

export async function executeVoiceTool(
  name: string,
  rawArgs: Record<string, unknown>,
  bridge: VoiceAppBridge,
): Promise<VoiceToolResult> {
  const snap = bridge.getSnapshot();

  switch (name) {
    case 'get_app_state': {
      return {
        ok: true,
        summary: 'Checked Loop state',
        data: {
          activeProject: snap.activeProjectName,
          activeThread: snap.activeThreadTitle,
          activeThreadRunning: snap.activeThreadRunning,
          activeView: snap.activeView,
          model: snap.modelName ?? snap.modelId,
          effort: snap.effort,
          waitingThreads: snap.threads
            .filter(t => t.status === 'waiting')
            .map(t => ({id: t.id, title: t.title, project: t.projectName})),
          pendingApproval: snap.pendingApproval,
        },
      };
    }

    case 'switch_thread': {
      const waiting = Boolean(rawArgs.waiting);
      const threadId =
        typeof rawArgs.thread_id === 'string' ? rawArgs.thread_id : undefined;

      const query =
        typeof rawArgs.query === 'string' ? rawArgs.query : undefined;

      let target: VoiceThreadInfo | undefined;

      if (waiting) {
        target =
          snap.threads.find(
            t => t.status === 'waiting' && t.id !== snap.activeThreadId,
          ) ?? snap.threads.find(t => t.status === 'waiting');

        if (!target) {
          return {ok: false, summary: 'No threads waiting'};
        }
      } else {
        target = findThread(snap.threads, threadId, query);

        if (!target) {
          return {
            ok: false,
            summary: `Thread not found: ${query ?? threadId ?? 'unknown'}`,
          };
        }
      }

      await bridge.openThread(target.id);

      return {
        ok: true,
        summary: `Switched to ${target.title}`,
        data: {threadId: target.id, title: target.title},
      };
    }

    case 'new_thread': {
      const projectQuery =
        typeof rawArgs.project === 'string' ? rawArgs.project : undefined;

      const freshWorktree = Boolean(rawArgs.fresh_worktree);
      const prompt =
        typeof rawArgs.prompt === 'string' && rawArgs.prompt.trim()
          ? rawArgs.prompt.trim()
          : undefined;

      const project = projectQuery
        ? findProject(snap.projects, projectQuery)
        : undefined;

      if (projectQuery && !project) {
        return {ok: false, summary: `Project not found: ${projectQuery}`};
      }

      await bridge.newThread({
        projectId: project?.id,
        freshWorktree,
        prompt,
      });

      const label = freshWorktree ? 'New worktree thread' : 'New thread';
      const where = project ? ` in ${project.name}` : '';

      return {
        ok: true,
        summary: prompt ? `${label}${where} & sent` : `${label}${where}`,
      };
    }

    case 'new_worktree': {
      const projectQuery =
        typeof rawArgs.project === 'string' ? rawArgs.project : undefined;

      const project = projectQuery
        ? findProject(snap.projects, projectQuery)
        : undefined;

      if (projectQuery && !project) {
        return {ok: false, summary: `Project not found: ${projectQuery}`};
      }

      bridge.newWorktree(project?.id);

      return {
        ok: true,
        summary: project
          ? `New worktree for ${project.name}`
          : 'Opened new worktree dialog',
      };
    }

    case 'switch_project': {
      const projectQuery =
        typeof rawArgs.project === 'string' ? rawArgs.project : '';

      const project = findProject(snap.projects, projectQuery);

      if (!project) {
        return {ok: false, summary: `Project not found: ${projectQuery}`};
      }

      await bridge.switchProject(project.id);

      return {
        ok: true,
        summary: `Switched to ${project.name}`,
        data: {projectId: project.id, name: project.name},
      };
    }

    case 'send_message': {
      const text = typeof rawArgs.text === 'string' ? rawArgs.text.trim() : '';

      if (!text) {
        return {ok: false, summary: 'Empty message'};
      }

      const threadRef =
        typeof rawArgs.thread === 'string' ? rawArgs.thread : undefined;

      const mode =
        rawArgs.mode === 'steer' || rawArgs.mode === 'queue'
          ? rawArgs.mode
          : undefined;

      let targetThreadId: string | undefined;
      let targetLabel = '';

      if (threadRef) {
        const target = findThread(snap.threads, threadRef, threadRef);

        if (!target) {
          return {ok: false, summary: `Thread not found: ${threadRef}`};
        }

        targetThreadId = target.id;
        targetLabel = ` to ${target.title}`;
      }

      await bridge.sendMessage({text, threadId: targetThreadId, mode});
      const preview = text.length > 42 ? `${text.slice(0, 42)}...` : text;

      return {
        ok: true,
        summary: `Sent${targetLabel}: "${preview}"`,
      };
    }

    case 'stop_turn': {
      if (!snap.activeThreadRunning) {
        return {ok: true, summary: 'Nothing running'};
      }

      bridge.stopTurn();

      return {ok: true, summary: 'Stopped running turn'};
    }

    case 'respond_to_approval': {
      const pending = snap.pendingApproval;

      if (!pending || pending.kind === 'question') {
        return {ok: false, summary: 'No pending approval'};
      }

      const approved = Boolean(rawArgs.approved);
      const note = typeof rawArgs.note === 'string' ? rawArgs.note : undefined;

      const remember = Boolean(rawArgs.remember);

      bridge.respondToApproval({
        requestId: pending.id,
        approved,
        note,
        remember,
      });

      return {
        ok: true,
        summary: approved ? 'Approved' : 'Rejected',
      };
    }

    case 'answer_question': {
      const pending = snap.pendingApproval;

      if (!pending || pending.kind !== 'question') {
        return {ok: false, summary: 'No pending question'};
      }

      const skipped = Boolean(rawArgs.skip);
      const answers = Array.isArray(rawArgs.answers)
        ? rawArgs.answers
        : undefined;

      bridge.answerQuestion({
        requestId: pending.id,
        answers,
        skipped,
      });

      return {
        ok: true,
        summary: skipped ? 'Skipped question' : 'Answered question',
      };
    }

    case 'navigate_view': {
      const view = rawArgs.view as
        | 'conversation'
        | 'changes'
        | 'context'
        | 'board'
        | 'overview'
        | 'bots'
        | 'memory'
        | 'settings'
        | 'usage';

      const settingsTab =
        typeof rawArgs.settings_tab === 'string'
          ? (rawArgs.settings_tab as VoiceSettingsTab)
          : undefined;

      const projectQuery =
        typeof rawArgs.project === 'string' ? rawArgs.project : undefined;

      const project = projectQuery
        ? findProject(snap.projects, projectQuery)
        : undefined;

      await bridge.navigateView({
        view,
        settingsTab,
        projectId: project?.id,
      });

      const label =
        view === 'settings' && settingsTab
          ? `Settings (${settingsTab})`
          : view.charAt(0).toUpperCase() + view.slice(1);

      return {ok: true, summary: `Opened ${label}`};
    }

    case 'control_ui': {
      const action = rawArgs.action as Parameters<
        VoiceAppBridge['controlUi']
      >[0]['action'];

      const url = typeof rawArgs.url === 'string' ? rawArgs.url : undefined;
      const path = typeof rawArgs.path === 'string' ? rawArgs.path : undefined;
      const panelTab =
        typeof rawArgs.panel_tab === 'string'
          ? (rawArgs.panel_tab as VoicePanelTab)
          : undefined;

      await bridge.controlUi({action, url, path, panelTab});

      const labels: Record<typeof action, string> = {
        toggle_sidebar: 'Toggled sidebar',
        toggle_terminal: 'Toggled terminal',
        open_terminal: 'Opened terminal',
        open_browser: url ? `Opened ${url}` : 'Opened browser',
        close_tab: 'Closed tab',
        toggle_panel: 'Toggled side panel',
        set_panel_tab: panelTab ? `Opened ${panelTab} panel` : 'Switched panel',
        open_file: path ? `Opened ${path}` : 'Opened file',
        open_command_palette: 'Opened command palette',
      };

      return {ok: true, summary: labels[action] ?? 'Updated UI'};
    }

    case 'open_bot': {
      const botQuery = typeof rawArgs.bot === 'string' ? rawArgs.bot : '';
      const message =
        typeof rawArgs.message === 'string' && rawArgs.message.trim()
          ? rawArgs.message.trim()
          : undefined;

      const bot = findBot(snap.bots, botQuery);

      if (!bot) {
        return {ok: false, summary: `Bot not found: ${botQuery}`};
      }

      await bridge.openBot(bot.id, message);

      return {
        ok: true,
        summary: message ? `Messaged ${bot.name}` : `Opened ${bot.name}`,
      };
    }

    case 'set_model': {
      const modelQuery =
        typeof rawArgs.model === 'string' ? rawArgs.model : undefined;

      const effort =
        typeof rawArgs.effort === 'string' ? rawArgs.effort : undefined;

      let matchedModel: VoiceModelInfo | undefined;

      if (modelQuery) {
        matchedModel = findModel(snap.models, modelQuery);

        if (!matchedModel) {
          return {ok: false, summary: `Model not found: ${modelQuery}`};
        }
      }

      await bridge.setModel({modelId: matchedModel?.id, effort});

      const parts: string[] = [];
      if (matchedModel) parts.push(matchedModel.name);
      if (effort) parts.push(`effort: ${effort}`);

      return {
        ok: true,
        summary: parts.length ? `Set ${parts.join(', ')}` : 'Updated model',
      };
    }

    case 'end_voice_session': {
      bridge.endVoiceSession();

      return {ok: true, summary: 'Voice control stopped'};
    }

    default:
      return {ok: false, summary: `Unknown tool: ${name}`};
  }
}
