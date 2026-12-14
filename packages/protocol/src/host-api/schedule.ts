import {z} from 'zod';

/** "09:00": hours and minutes on the user's clock. */
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

function ymd(date: string): [number, number, number] {
  const [y, mo, d] = date.split('-').map(Number);

  return [y ?? 0, mo ?? 1, d ?? 1];
}

function isValidDate(date: string): boolean {
  const [y, mo, d] = ymd(date);
  const dt = new Date(y, mo - 1, d);

  return (
    dt.getFullYear() === y && dt.getMonth() === mo - 1 && dt.getDate() === d
  );
}

/** "2026-12-10": calendar date on the user's clock. */
const DateStr = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(isValidDate, 'Invalid calendar date');

/**
 * When a routine runs, on the computer's local clock. `weekdays` is Monday to Friday; `weekly` runs on `day`
 * (0 Sunday … 6 Saturday); `hourly` runs every hour at `minute`; `once` runs a single time on `date` at `time` and
 * disables itself afterward.
 */
export const Schedule = z.discriminatedUnion('kind', [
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
  z.object({
    kind: z.literal('once'),
    date: DateStr,
    time: Time,
  }),
]);
export type Schedule = z.infer<typeof Schedule>;

/** A one-off run some minutes from now, as an agent asks for it; resolved to a `once` schedule when saved. */
export const OnceInMinutes = z.object({
  kind: z.literal('once'),
  inMinutes: z
    .number()
    .int()
    .min(1)
    .max(525_600)
    .describe('Minutes from now to fire once, e.g. 15'),
});

/** A schedule as tools accept it: any `Schedule`, or a one-off `inMinutes` from now. */
export const ScheduleInput = z.union([Schedule, OnceInMinutes]);
export type ScheduleInput = z.infer<typeof ScheduleInput>;

/** The schedule a tool's input stands for at `now`: `inMinutes` becomes a one-off at that minute, rounded up. */
export function resolveSchedule(input: ScheduleInput, now: number): Schedule {
  if ('inMinutes' in input)
    return onceScheduleAt(
      Math.ceil((now + input.inMinutes * 60_000) / 60_000) * 60_000,
    );

  return input;
}

/** Formats a local timestamp (ms since the epoch) as a one-off schedule. */
export function onceScheduleAt(ms: number): Extract<Schedule, {kind: 'once'}> {
  const d = new Date(ms);
  const pad = (n: number, len = 2) => String(n).padStart(len, '0');

  return {
    kind: 'once',
    date: `${pad(d.getFullYear(), 4)}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`,
    time: `${pad(d.getHours())}:${pad(d.getMinutes())}`,
  };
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

/**
 * The first time the schedule fires strictly after `after` (ms since the epoch), on the local clock, or `null` when a
 * one-off schedule is already at or before `after`.
 */
export function nextRunAt(schedule: Schedule, after: number): number | null {
  if (schedule.kind === 'once') {
    const [y, mo, d] = ymd(schedule.date);
    const [h, m] = hm(schedule.time);
    const first = new Date(y, mo - 1, d, h, m, 0, 0);
    const at = first.getTime();
    if (at > after) return at;

    // During a DST fall-back overlap, the same wall-clock date/time occurs a second time after the offset shift.
    const shiftMinutes =
      new Date(at + 60 * 60_000).getTimezoneOffset() -
      first.getTimezoneOffset();

    if (shiftMinutes > 0) {
      const second = new Date(at + shiftMinutes * 60_000);
      if (
        second.getTime() > after &&
        second.getFullYear() === y &&
        second.getMonth() === mo - 1 &&
        second.getDate() === d &&
        second.getHours() === h &&
        second.getMinutes() === m
      )
        return second.getTime();
    }

    return null;
  }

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

function calendarDate(date: string): string {
  const [y, mo, d] = ymd(date);

  return new Date(y, mo - 1, d).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

/** "Every weekday at 9:00 AM", for lists and forms. */
export function describeSchedule(schedule: Schedule): string {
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
    case 'once':
      return `Once on ${calendarDate(schedule.date)} at ${clock(schedule.time)}`;
  }
}
