import {z} from 'zod';

import {
  Attachment,
  type CoreEvent,
  MAX_ATTACHMENTS,
  type TurnStatus,
} from '../index.ts';
import {ApprovalPolicy, NetworkAccess} from '../settings.ts';
import {AttachmentInput, Id} from './inputs.ts';

/** Why Run now refused: the last run hasn't finished. The app matches it to offer running anyway. */
export const STILL_GOING = 'Its last run is still going.';

/** "09:00": hours and minutes on the user's clock. */
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * When an automation runs, on the computer's local clock. `weekdays` is Monday to Friday; `weekly` runs on `day`
 * (0 Sunday … 6 Saturday); `hourly` runs every hour at `minute`.
 */
export const AutomationSchedule = z.discriminatedUnion('kind', [
  z.object({kind: z.literal('daily'), time: Time}),
  z.object({kind: z.literal('weekdays'), time: Time}),
  z.object({
    kind: z.literal('weekly'),
    day: z.number().int().min(0).max(6),
    time: Time,
  }),
  z.object({
    kind: z.literal('hourly'),
    minute: z.number().int().min(0).max(59),
  }),
]);
export type AutomationSchedule = z.infer<typeof AutomationSchedule>;

/** A file on an automation's form: one it already has (by id), or a new one to save with it. */
export const AutomationFileInput = z.union([
  z.strictObject({id: Attachment.shape.id}),
  AttachmentInput,
]);
export type AutomationFileInput = z.infer<typeof AutomationFileInput>;

/** What the user fills in on an automation's form. */
export const AutomationInput = z.object({
  name: z.string().trim().min(1).max(120),
  /** The message each run starts with. */
  prompt: z.string().trim().min(1).max(20_000),
  /** Runs are threads in this project. */
  projectId: Id,
  /** The model runs use; null for the default model at the time of the run. */
  modelId: Id.nullable(),
  /** The model's reasoning effort for runs; null (or absent, on older ones) for the model's own setting. */
  effort: z.string().min(1).max(50).nullable().optional(),
  /** What a run may do without asking, since nobody watches it. */
  policy: ApprovalPolicy,
  /** Internet access for a run's commands; null (or absent) for the app's setting. */
  network: NetworkAccess.nullable().optional(),
  /** Files sent with every run's message. Absent keeps the ones it has. */
  attachments: z.array(AutomationFileInput).max(MAX_ATTACHMENTS).optional(),
  /** The MCP servers a run gets, by name; null for every enabled one. */
  mcpServers: z.array(z.string().min(1).max(200)).max(100).nullable(),
  schedule: AutomationSchedule,
  enabled: z.boolean(),
  /** Show a system notification when a run finishes or needs the user. */
  notify: z.boolean(),
});
export type AutomationInput = z.infer<typeof AutomationInput>;

export interface Automation extends Omit<AutomationInput, 'attachments'> {
  /** Saved in the automation's own folder; copied into each run's thread. */
  attachments?: Attachment[];
  id: string;
  createdAt: number;
  updatedAt: number;
  /** When it runs next, in ms since the epoch; null while it's turned off. */
  nextRunAt: number | null;
  lastRunAt: number | null;
}

/**
 * How a run ended. `interrupted`: the app closed while it ran. `skipped`: it was due while the last run was still
 * going, so it didn't start.
 */
export type AutomationOutcome =
  | 'done'
  | 'failed'
  | 'stopped'
  | 'interrupted'
  | 'skipped';

/** One run of an automation. Its thread holds the conversation; this is the part the Inbox lists. */
export interface AutomationRun {
  id: string;
  automationId: string;
  /** The thread it ran in; null when it couldn't start (no project, no model). */
  threadId: string | null;
  startedAt: number;
  /** Null while it's still going. */
  finishedAt: number | null;
  outcome: AutomationOutcome | null;
  /** The start of the run's last answer, for one-line lists. */
  summary: string | null;
  error: string | null;
  /** The user started it with Run now. */
  manual: boolean;
  /** It was due while the app was closed and ran when it opened again. */
  caughtUp: boolean;
}

export interface AutomationsView {
  automations: Automation[];
  /** Newest first. */
  runs: AutomationRun[];
}

type ApprovalRequest = Extract<CoreEvent, {type: 'approval.request'}>;

/** Where a run's thread stands, read from its events: what the Inbox shows of it. */
export interface RunDigest {
  /** The latest turn's answer: what the agent wrote after its last tool call, or all it wrote if that's empty. */
  answer: string;
  /** How the latest turn ended; null while it's running, or when there's no turn yet. */
  status: TurnStatus | null;
  error: string | null;
  durationMs: number | null;
  /** Approvals and questions the thread is waiting on, oldest first. */
  pending: ApprovalRequest[];
}

/**
 * Which run of its automation a thread is, counting from 1 for the oldest run that started a thread; null when it isn't
 * one. Runs are kept newest first, and only the most recent are kept, so very old runs fall out of the count.
 */
export function runNumber(
  runs: readonly AutomationRun[],
  automationId: string,
  threadId: string,
): number | null {
  const started = runs
    .filter(r => r.automationId === automationId && r.threadId)
    .toSorted((a, b) => b.startedAt - a.startedAt);

  const at = started.findIndex(r => r.threadId === threadId);

  return at < 0 ? null : started.length - at;
}

export function runDigest(events: readonly CoreEvent[]): RunDigest {
  const start = events.findLastIndex(e => e.type === 'turn.started');
  const turn = start < 0 ? [] : events.slice(start);
  let all = '';
  let tail = '';
  let finished: Extract<CoreEvent, {type: 'turn.finished'}> | undefined;

  for (const e of turn) {
    if (e.type === 'assistant.delta') {
      all += e.text;
      tail += e.text;
    } else if (e.type === 'tool.started') {
      tail = '';
      if (all && !all.endsWith('\n')) all += '\n\n';
    } else if (e.type === 'turn.finished') finished = e;
  }

  const resolved = new Set(
    events.flatMap(e => (e.type === 'approval.resolved' ? [e.requestId] : [])),
  );

  return {
    answer: (tail.trim() || all).trim(),
    status: finished?.status ?? null,
    error: finished?.error ?? null,
    durationMs: finished?.durationMs ?? null,
    // A finished turn isn't waiting on anything, whatever it left unanswered.
    pending: finished
      ? []
      : turn.filter(
          (e): e is ApprovalRequest =>
            e.type === 'approval.request' && !resolved.has(e.requestId),
        ),
  };
}

/** The first line worth showing of an answer, without Markdown marks, for one-line lists. */
export function answerSummary(answer: string, max = 200): string | null {
  const line = answer
    .split('\n')
    .map(l =>
      l
        .replace(/^\s*(#+|[-*+]|\d+\.|>)\s*/, '')
        .replace(/[*_`]/g, '')
        .trim(),
    )
    .find(l => l.length > 0);

  if (!line) return null;

  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
}

const DAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
];

function hm(time: string): [number, number] {
  const [h, m] = time.split(':').map(Number);

  return [h ?? 0, m ?? 0];
}

/** The first time the schedule fires strictly after `after` (ms since the epoch), on the local clock. */
export function nextRunAt(schedule: AutomationSchedule, after: number): number {
  const from = new Date(after);

  if (schedule.kind === 'hourly') {
    const at = new Date(from);
    at.setMinutes(schedule.minute, 0, 0);
    if (at.getTime() <= after) at.setHours(at.getHours() + 1);

    return at.getTime();
  }

  const [h, m] = hm(schedule.time);

  // Day by day from today; a week and a day covers every schedule. setDate keeps the wall-clock time across DST.
  for (let i = 0; i <= 8; i++) {
    const at = new Date(from);
    at.setDate(from.getDate() + i);
    at.setHours(h, m, 0, 0);
    if (at.getTime() <= after) continue;
    const day = at.getDay();
    if (schedule.kind === 'weekdays' && (day === 0 || day === 6)) continue;
    if (schedule.kind === 'weekly' && day !== schedule.day) continue;

    return at.getTime();
  }

  throw new Error('No next run for this schedule.');
}

function clock(time: string): string {
  const [h, m] = hm(time);

  return new Date(2000, 0, 1, h, m).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** "Every weekday at 9:00 AM", for lists and the form's summary. */
export function describeSchedule(schedule: AutomationSchedule): string {
  switch (schedule.kind) {
    case 'daily':
      return `Every day at ${clock(schedule.time)}`;
    case 'weekdays':
      return `Every weekday at ${clock(schedule.time)}`;
    case 'weekly':
      return `Every ${DAY_NAMES[schedule.day]} at ${clock(schedule.time)}`;
    case 'hourly':
      return schedule.minute === 0
        ? 'Every hour'
        : `Every hour at :${String(schedule.minute).padStart(2, '0')}`;
  }
}
