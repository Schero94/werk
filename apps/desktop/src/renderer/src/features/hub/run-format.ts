import type {StatusTone} from '@/components/status-dot';

/** Where an Inbox entry or a bot's earlier run stands: its thread knows when a reply or an approval restarted it. */
export type RunState =
  | 'running'
  | 'waiting'
  | 'done'
  | 'failed'
  | 'stopped'
  | 'skipped';

export const RUN_STATE: Record<RunState, {tone: StatusTone; label: string}> = {
  done: {tone: 'good', label: 'Done'},
  failed: {tone: 'bad', label: 'Failed'},
  running: {tone: 'warn', label: 'Running'},
  waiting: {tone: 'warn', label: 'Needs you'},
  stopped: {tone: 'idle', label: 'Stopped'},
  skipped: {tone: 'idle', label: 'Skipped'},
};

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
