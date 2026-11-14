import type {ApprovalPolicy, ModelSummary} from '@n8n-loop/protocol';
import type {
  Automation,
  AutomationRun,
  AutomationSchedule,
} from '@n8n-loop/protocol/host-api/automations';
import type {Project, ThreadSummary} from '@n8n-loop/protocol/host-api/types';
import {FolderIcon} from 'lucide-react';
import type {ReactNode} from 'react';

import type {StatusTone} from '@/components/status-dot';
import {Badge} from '@/components/ui/badge';
import {McpLogo} from '@/features/mcp';
import {ProjectGlyph} from '@/features/projects';
import {POLICIES} from '@/features/settings';

/** Where a run stands, from its record and its thread: the thread knows when a reply or an approval restarted it. */
export type RunState =
  | 'running'
  | 'waiting'
  | 'done'
  | 'failed'
  | 'stopped'
  | 'skipped';

export {runNumber} from '@n8n-loop/protocol/host-api/automations';

export function runState(
  run: AutomationRun,
  thread: ThreadSummary | undefined,
): RunState {
  if (thread?.status === 'waiting') return 'waiting';
  if (thread?.status === 'running') return 'running';
  if (run.finishedAt === null) return thread ? 'running' : 'failed';

  switch (run.outcome) {
    case 'done':
      return 'done';
    case 'stopped':
      return 'stopped';
    case 'skipped':
      return 'skipped';
    default:
      return 'failed';
  }
}

export const RUN_STATE: Record<RunState, {tone: StatusTone; label: string}> = {
  done: {tone: 'good', label: 'Done'},
  failed: {tone: 'bad', label: 'Failed'},
  running: {tone: 'warn', label: 'Running'},
  waiting: {tone: 'warn', label: 'Needs you'},
  stopped: {tone: 'idle', label: 'Stopped'},
  skipped: {tone: 'idle', label: 'Skipped'},
};

/** "Needs you" and "Failed" as the app's badges; other states need no tag. */
export function RunBadge({state}: {state: RunState}) {
  if (state === 'waiting') return <Badge variant="warning">Needs you</Badge>;
  if (state === 'failed') return <Badge variant="destructive">Failed</Badge>;

  return null;
}

/** The one line a run shows in lists. */
export function runLine(run: AutomationRun, state: RunState): string {
  if (state === 'running') return 'Working on it…';
  if (state === 'skipped') return 'Skipped: the last run was still going';
  if (run.outcome === 'interrupted')
    return 'Cut off when n8n Loop closed. Open it to continue';

  return run.summary ?? run.error ?? RUN_STATE[state].label;
}

const pad = (n: number) => String(n).padStart(2, '0');
const clock = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

function dayDiff(ms: number, now = Date.now()): number {
  const a = new Date(ms);
  const b = new Date(now);
  a.setHours(0, 0, 0, 0);
  b.setHours(0, 0, 0, 0);

  return Math.round((b.getTime() - a.getTime()) / 86_400_000);
}

/** "Today, 08:00", "Yesterday, 17:30", "Mon 3 Nov, 08:00". */
export function when(ms: number): string {
  const d = new Date(ms);
  const days = dayDiff(ms);
  const day =
    days === 0
      ? 'Today'
      : days === 1
        ? 'Yesterday'
        : d.toLocaleDateString(undefined, {
            weekday: 'short',
            day: 'numeric',
            month: 'short',
          });

  return `${day}, ${clock(d)}`;
}

/** The short form for a list row: the time today and yesterday, the date before that. */
export function shortWhen(ms: number): string {
  const days = dayDiff(ms);
  if (days <= 1) return clock(new Date(ms));

  return new Date(ms).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });
}

/** Which Inbox group a result falls in. */
export function dayGroup(ms: number): 'Today' | 'Yesterday' | 'Earlier' {
  const days = dayDiff(ms);

  return days === 0 ? 'Today' : days === 1 ? 'Yesterday' : 'Earlier';
}

/** "in 24 minutes", "today at 17:00", "tomorrow at 08:00", "Friday at 16:00". */
export function upcoming(ms: number): string {
  const minutes = Math.round((ms - Date.now()) / 60_000);
  if (minutes < 1) return 'in a moment';
  if (minutes < 60) return `in ${minutes} minute${minutes === 1 ? '' : 's'}`;
  const days = -dayDiff(ms);
  const at = clock(new Date(ms));
  if (days === 0) return `today at ${at}`;
  if (days === 1) return `tomorrow at ${at}`;

  return `${new Date(ms).toLocaleDateString(undefined, {weekday: 'long'})} at ${at}`;
}

export function duration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;

  return `${Math.floor(s / 60)}m ${pad(s % 60)}s`;
}

export const policyOf = (p: ApprovalPolicy) =>
  POLICIES.find(x => x.value === p) ?? POLICIES[0]!;

export function modelName(
  models: readonly ModelSummary[],
  id: string | null,
  defaultModelId: string | null,
): string {
  if (id === null) {
    const fallback = models.find(m => m.id === defaultModelId);

    return fallback ? `Default (${fallback.name})` : 'Default model';
  }

  return models.find(m => m.id === id)?.name ?? 'A removed model';
}

export function ServerStack({names}: {names: readonly string[] | null}) {
  if (names === null)
    return <span className="type-caption text-muted-ink">All MCP servers</span>;
  if (names.length === 0)
    return <span className="type-caption text-muted-soft">No MCP servers</span>;

  return (
    <span className="flex items-center -space-x-1">
      {names.map(n => (
        <span
          key={n}
          className="flex rounded-[5px] ring-2 ring-surface"
          title={n}
        >
          <McpLogo server={n} size={16} />
        </span>
      ))}
    </span>
  );
}

export function Meta({icon, children}: {icon: ReactNode; children: ReactNode}) {
  return (
    <span className="inline-flex items-center gap-1.5 type-caption text-muted-ink [&_svg]:text-muted-soft">
      {icon}
      {children}
    </span>
  );
}

export function ProjectMeta({project}: {project: Project | undefined}) {
  if (!project)
    return (
      <Meta icon={<FolderIcon size={12} />}>
        <span>A removed project</span>
      </Meta>
    );

  return (
    <Meta icon={<ProjectGlyph icon={project.icon} size={12} />}>
      {project.name}
    </Meta>
  );
}

/** Starting points on the Automations page. MCP servers the user doesn't have are dropped when one is picked. */
export const IDEAS: {
  name: string;
  prompt: string;
  schedule: AutomationSchedule;
  mcpServers: string[];
}[] = [
  {
    name: 'Morning brief',
    prompt:
      'Check my Linear issues and Slack mentions since yesterday and give me a short brief: what needs me today, and what can wait.',
    schedule: {kind: 'weekdays', time: '08:00'},
    mcpServers: ['linear', 'slack'],
  },
  {
    name: 'Triage new Linear issues',
    prompt:
      'Read the issues filed in the last day, label them, and flag anything urgent to me.',
    schedule: {kind: 'weekdays', time: '09:30'},
    mcpServers: ['linear'],
  },
  {
    name: 'Dependency check',
    prompt:
      'Check for outdated or vulnerable dependencies and tell me which upgrades look safe.',
    schedule: {kind: 'weekly', day: 1, time: '07:00'},
    mcpServers: [],
  },
];

export type {Automation};
