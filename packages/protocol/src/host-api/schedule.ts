import {z} from 'zod';

/** "09:00": hours and minutes on the user's clock. */
const Time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);

/**
 * When a routine runs, on the computer's local clock. `weekdays` is Monday to Friday; `weekly` runs on `day`
 * (0 Sunday … 6 Saturday); `hourly` runs every hour at `minute`.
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
]);
export type Schedule = z.infer<typeof Schedule>;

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
export function nextRunAt(schedule: Schedule, after: number): number {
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
  }
}
