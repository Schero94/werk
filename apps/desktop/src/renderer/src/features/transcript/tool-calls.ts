import {host} from '@/lib/host';

import type {Item, JobInfo} from './transcript-reducer';

/** "3:25", "1:02:07": how long a command has run. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, '0');

  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/**
 * What a run_command call's terminal shows: the call's own result, or for a command left running in the background,
 * what the command printed and how it ended.
 */
export function commandState(item: Extract<Item, {kind: 'tool'}>): {
  output: string;
  /** How many characters streamed in all while it runs; see the item's `streamed`. */
  streamed?: number;
  status: 'running' | 'ok' | 'error';
  job?: JobInfo;
} {
  const {job} = item;
  if (!job)
    return {
      output: item.output,
      status: item.status,
      ...(item.status === 'running' &&
        item.streamed !== undefined && {streamed: item.streamed}),
    };
  if (job.state === 'running')
    return {
      output: job.output,
      status: 'running',
      job,
      ...(job.streamed !== undefined && {streamed: job.streamed}),
    };
  const ending =
    job.state === 'exited'
      ? `exit code ${job.exitCode ?? 'null'}`
      : job.state === 'stopped'
        ? job.stoppedBy === 'user'
          ? 'stopped by you'
          : 'stopped by the agent'
        : 'ended when the app closed';

  return {
    output: `${job.output.replace(/\s+$/, '') || '(no output)'}\n\n[${ending}]`,
    status: job.state === 'exited' && job.exitCode !== 0 ? 'error' : 'ok',
    job,
  };
}

/** Stops a command running in the background. */
export function stopJob(jobId: string): void {
  void host.send({type: 'job.stop', jobId});
}

/** A run_command call's command and working directory, or null when the input isn't one. */
export function commandInput(
  input: unknown,
): {command: string; cwd?: string} | null {
  if (!input || typeof input !== 'object') return null;
  const {command, cwd} = input as Record<string, unknown>;
  if (typeof command !== 'string') return null;

  return {command, cwd: typeof cwd === 'string' && cwd ? cwd : undefined};
}

export function editStrings(
  input: unknown,
): {oldString: string; newString: string} | null {
  if (!input || typeof input !== 'object') return null;
  const {old_string, new_string} = input as Record<string, unknown>;
  if (typeof old_string !== 'string' || typeof new_string !== 'string')
    return null;

  return {oldString: old_string, newString: new_string};
}
