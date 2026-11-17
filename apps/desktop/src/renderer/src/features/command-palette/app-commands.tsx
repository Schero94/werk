import type {
  AppSettings,
  ThreadSummary,
} from '@n8n-loop/protocol/host-api/types';
import {
  BrainIcon,
  CpuIcon,
  FileDiffIcon,
  FileInputIcon,
  FolderIcon,
  LifeBuoyIcon,
  MessageSquareIcon,
  MessagesSquareIcon,
  PanelLeftIcon,
  PlugIcon,
  PlusIcon,
  SettingsIcon,
  TerminalIcon,
} from 'lucide-react';

import {capitalize} from '@/lib/model-format';

import type {PaletteCommand} from './command-palette';
import {explorerCommands, type ProjectFiles} from './explorer-commands';

const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60_000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  if (m < 60 * 24) return `${Math.round(m / 60)}h`;

  return `${Math.round(m / 60 / 24)}d`;
};

export interface AppCommandsInput {
  settings: AppSettings | null | undefined;
  modelId: string | null | undefined;
  threads: ThreadSummary[];
  currentThreadId: string | null;
  projectName: (projectId: string) => string | undefined;
  /** Every project, for the switcher. */
  projects?: {id: string; name: string}[];
  currentProjectId?: string | null;
  /** Opens a new thread in another project. */
  switchProject?: (projectId: string) => void;
  /** Set when a local thread is open: the file rows show then. */
  files?: ProjectFiles;
  /** Set when the open thread has changes to show. */
  openChanges?: () => void;
  /** Set when a terminal can open here. */
  toggleTerminal?: () => void;
  newThread?: () => void;
  openThread: (id: string) => void;
  toggleSidebar: () => void;
  openMemory: () => void;
  openSettings: (tab?: 'mcp') => void;
  selectModel: (id: string) => void;
  setEffort: (modelId: string, effort: string) => void;
  /** Set when the open thread can be saved to a file as a problem report. */
  reportProblem?: () => void;
  /** Set when threads can be imported from a file here. */
  importThread?: () => void;
  /** Factory's rows, shown after the actions. */
  factory?: PaletteCommand[];
}

/** Everything the Cmd+K palette offers, given what's open now. */
export function appCommands(a: AppCommandsInput): PaletteCommand[] {
  const model = a.settings?.models.find(m => m.id === a.modelId);
  const levels = model?.reasoning?.levels ?? [];
  const actions: PaletteCommand[] = [];
  // Each project, found from the top level once something is typed (it's also under "Switch project").
  const projects: PaletteCommand[] = [];

  if (a.newThread)
    actions.push({
      id: 'new',
      group: 'Actions',
      label: 'New thread',
      icon: <PlusIcon />,
      run: a.newThread,
    });

  if (a.switchProject && (a.projects?.length ?? 0) > 1) {
    const current = a.projects!.find(p => p.id === a.currentProjectId);
    actions.push({
      id: 'project',
      group: 'Actions',
      label: 'Switch project',
      icon: <FolderIcon />,
      keywords: 'project workspace open change',
      meta: current?.name,
      placeholder: 'Pick a project…',
      items: () =>
        a.projects!.map(p => ({
          id: p.id,
          group: 'Project',
          label: p.name,
          icon: <FolderIcon />,
          meta: p.id === current?.id ? 'Current' : undefined,
          back: true,
          run: () => {
            if (p.id !== current?.id) a.switchProject!(p.id);
          },
        })),
    });

    for (const p of a.projects!)
      projects.push({
        id: `project:${p.id}`,
        group: 'Projects',
        label: p.name,
        icon: <FolderIcon />,
        keywords: 'project',
        meta: p.id === current?.id ? 'Current project' : 'Project',
        searchOnly: true,
        run: () => {
          if (p.id !== current?.id) a.switchProject!(p.id);
        },
      });
  }

  if (a.settings?.models.length)
    actions.push({
      id: 'model',
      group: 'Actions',
      label: 'Change model',
      icon: <CpuIcon />,
      meta: model?.name,
      placeholder: 'Pick a model…',
      items: () =>
        a.settings!.models.map(m => ({
          id: m.id,
          group: 'Model',
          label: m.name,
          keywords: m.providerName,
          meta: m.id === model?.id ? 'Current' : m.providerName,
          run: () => a.selectModel(m.id),
        })),
    });
  if (model && levels.length)
    actions.push({
      id: 'effort',
      group: 'Actions',
      label: 'Change reasoning effort',
      icon: <BrainIcon />,
      keywords: 'thinking',
      meta: capitalize(model.effort ?? ''),
      placeholder: 'Pick an effort…',
      items: () =>
        levels.map(l => ({
          id: l,
          group: 'Effort',
          label: capitalize(l),
          meta: l === model.effort ? 'Current' : undefined,
          run: () => a.setEffort(model.id, l),
        })),
    });
  if (a.toggleTerminal)
    actions.push({
      id: 'terminal',
      group: 'Actions',
      label: 'Toggle terminal',
      icon: <TerminalIcon />,
      meta: '⌃`',
      run: a.toggleTerminal,
    });

  if (a.reportProblem)
    actions.push({
      id: 'report',
      group: 'Actions',
      label: 'Report a problem…',
      keywords: 'bug issue debug export share save file',
      icon: <LifeBuoyIcon />,
      run: a.reportProblem,
    });

  if (a.importThread)
    actions.push({
      id: 'import',
      group: 'Actions',
      label: 'Import thread…',
      keywords: 'open file loopthread',
      icon: <FileInputIcon />,
      run: a.importThread,
    });
  actions.push({
    id: 'sidebar',
    group: 'Actions',
    label: 'Toggle sidebar',
    icon: <PanelLeftIcon />,
    run: a.toggleSidebar,
  });

  const threads = a.threads
    .filter(t => !t.archivedAt && t.id !== a.currentThreadId)
    .sort((x, y) => y.updatedAt - x.updatedAt)
    .map((t): PaletteCommand => {
      const project = a.projectName(t.projectId);

      return {
        id: `thread:${t.id}`,
        group: 'Threads',
        label: t.title || 'Untitled thread',
        keywords: project,
        icon: <MessageSquareIcon />,
        meta: [project, ago(t.updatedAt)].filter(Boolean).join(' · '),
        run: () => a.openThread(t.id),
      };
    });

  const pages: PaletteCommand[] = [
    {
      id: 'threads',
      group: 'Go to',
      label: 'Threads…',
      icon: <MessagesSquareIcon />,
      keywords: 'recent history conversations switch',
      placeholder: 'Search threads…',
      items: () => threads,
    },
    ...(a.openChanges
      ? [
          {
            id: 'changes',
            group: 'Go to',
            label: 'Changes',
            icon: <FileDiffIcon />,
            run: a.openChanges,
          },
        ]
      : []),
    {
      id: 'memory',
      group: 'Go to',
      label: 'Memory',
      icon: <BrainIcon />,
      run: a.openMemory,
    },
    {
      id: 'mcp',
      group: 'Go to',
      label: 'MCP servers',
      icon: <PlugIcon />,
      keywords: 'settings',
      run: () => a.openSettings('mcp'),
    },
    {
      id: 'settings',
      group: 'Go to',
      label: 'Settings',
      icon: <SettingsIcon />,
      run: () => a.openSettings(),
    },
  ];

  return [
    ...(a.files ? explorerCommands(a.files) : []),
    ...actions,
    ...(a.factory ?? []),
    ...pages,
    ...projects,
  ];
}
