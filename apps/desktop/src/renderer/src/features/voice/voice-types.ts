export type VoicePanelTab =
  | 'changes'
  | 'files'
  | 'agents'
  | 'ports'
  | 'scripts'
  | 'schedules'
  | 'issue';

export type VoiceSettingsTab =
  | 'general'
  | 'models'
  | 'mcp'
  | 'skills'
  | 'integrations'
  | 'account'
  | 'about';

export type VoiceStatus =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'thinking'
  | 'speaking'
  | 'error';

export type VoiceMode = 'vad' | 'ptt';

export interface VoiceActionLog {
  id: string;
  tool: string;
  summary: string;
  ok: boolean;
  at: number;
}

export interface VoiceThreadInfo {
  id: string;
  title: string;
  projectId: string;
  projectName: string;
  status: 'idle' | 'running' | 'waiting';
  unread: boolean;
  failed: boolean;
  updatedAt: number;
}

export interface VoiceProjectInfo {
  id: string;
  name: string;
}

export interface VoiceBotInfo {
  id: string;
  name: string;
  threadId: string;
  status: 'idle' | 'running' | 'waiting';
}

export interface VoiceModelInfo {
  id: string;
  name: string;
  efforts?: string[];
}

export interface VoicePendingApproval {
  id: string;
  kind: 'tool' | 'app' | 'question';
  summary: string;
  questions?: Array<{
    prompt: string;
    type: 'choice' | 'confirm' | 'text';
    options?: string[];
    multiple?: boolean;
  }>;
}

export interface VoiceAppSnapshot {
  activeProjectId: string | null;
  activeProjectName: string | null;
  activeThreadId: string | null;
  activeThreadTitle: string | null;
  activeThreadRunning: boolean;
  activeView: string;
  sidebarOpen: boolean;
  panelOpen: boolean;
  panelTab: VoicePanelTab;
  modelId: string | null;
  modelName: string | null;
  effort: string | null;
  pendingApproval: VoicePendingApproval | null;
  projects: VoiceProjectInfo[];
  threads: VoiceThreadInfo[];
  bots: VoiceBotInfo[];
  models: VoiceModelInfo[];
}

export interface VoiceToolResult {
  ok: boolean;
  summary: string;
  data?: Record<string, unknown>;
}

export interface VoiceAppBridge {
  getSnapshot: () => VoiceAppSnapshot;
  openThread: (threadId: string) => Promise<void> | void;
  newThread: (opts: {
    projectId?: string;
    freshWorktree?: boolean;
    prompt?: string;
  }) => Promise<void> | void;
  newWorktree: (projectId?: string) => void;
  switchProject: (projectId: string) => Promise<void> | void;
  sendMessage: (opts: {
    text: string;
    threadId?: string;
    mode?: 'steer' | 'queue';
  }) => Promise<void> | void;
  stopTurn: () => void;
  respondToApproval: (opts: {
    requestId: string;
    approved: boolean;
    note?: string;
    remember?: boolean;
  }) => void;
  answerQuestion: (opts: {
    requestId: string;
    answers?: unknown[];
    skipped?: boolean;
  }) => void;
  navigateView: (opts: {
    view:
      | 'conversation'
      | 'changes'
      | 'context'
      | 'board'
      | 'overview'
      | 'bots'
      | 'memory'
      | 'settings'
      | 'usage';
    settingsTab?: VoiceSettingsTab;
    projectId?: string;
  }) => Promise<void> | void;
  controlUi: (opts: {
    action:
      | 'toggle_sidebar'
      | 'toggle_terminal'
      | 'open_terminal'
      | 'open_browser'
      | 'close_tab'
      | 'toggle_panel'
      | 'set_panel_tab'
      | 'open_file'
      | 'open_command_palette';
    url?: string;
    path?: string;
    panelTab?: VoicePanelTab;
  }) => Promise<void> | void;
  openBot: (botId: string, message?: string) => Promise<void> | void;
  setModel: (opts: {modelId?: string; effort?: string}) => Promise<void> | void;
  endVoiceSession: () => void;
}
