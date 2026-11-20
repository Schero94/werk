import type {Item} from './transcript-reducer';

export interface RunningJob {
  id: string;
  callId: string;
  command: string;
  /** What the agent said the command does, shown in place of the command when it said. */
  description?: string;
  startedAt: number;
  waiting: boolean;
  /** The last line it printed. */
  latest: string;
}

// Colour and cursor codes, so the bar shows the line's text.
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

/** The last line with text in it; only the tail is read, since a long build's output reruns this on every line. */
function lastLine(output: string): string {
  const lines = output
    .slice(-4000)
    .replace(ANSI, '')
    .split(/\r?\n|\r/);

  return lines.findLast(line => line.trim())?.trim() ?? '';
}

/** The background commands still running in a thread, oldest first. */
export function runningJobs(items: readonly Item[]): RunningJob[] {
  const out: RunningJob[] = [];

  for (const item of items) {
    if (item.kind !== 'tool' || item.job?.state !== 'running') continue;
    const {command, description} = (item.input ?? {}) as {
      command?: unknown;
      description?: unknown;
    };

    out.push({
      id: item.job.id,
      callId: item.id,
      command: typeof command === 'string' ? command : item.job.id,
      ...(typeof description === 'string' &&
        description.trim() && {description: description.trim()}),
      startedAt: item.job.startedAt,
      waiting: item.job.waiting,
      latest: lastLine(item.job.output),
    });
  }

  return out;
}
