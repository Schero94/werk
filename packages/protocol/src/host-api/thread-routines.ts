import {z} from 'zod';

import {Schedule} from './schedule.ts';

/** How many schedules one thread may have at once. */
export const MAX_THREAD_ROUTINES = 20;

/**
 * A thread's own schedule: a reminder or a recurring ask that posts `prompt` into the thread when it's due, the way a
 * bot's routine posts into the bot's conversation. A one-off (`once`) is removed once it fires.
 */
export interface ThreadRoutine {
  id: string;
  threadId: string;
  /** The message the thread gets each time it fires. */
  prompt: string;
  schedule: Schedule;
  enabled: boolean;
  /** When it runs next, in ms since the epoch; null while it's off. */
  nextRunAt: number | null;
  lastRunAt: number | null;
  createdAt: number;
}

/** A schedule the user adds to a thread from its Schedules panel. */
export const ThreadRoutineInput = z.object({
  prompt: z.string().trim().min(1).max(20_000),
  schedule: Schedule,
});
export type ThreadRoutineInput = z.infer<typeof ThreadRoutineInput>;
