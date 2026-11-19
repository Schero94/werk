/**
 * The host's log. Each part takes a logger named for it (`logger('worktrees')`), and its lines are written as
 * `[worktrees] message`, the way the host's warnings already read.
 *
 * Probes, where a failure is an answer (a branch that isn't there, a file that can't be read), keep their own
 * `.catch(() => fallback)`. Everything else that's let go on purpose, e.g. a rollback step after the real error, goes
 * through `ignore(reason)`, so it's still seen when it fails.
 */

export type LogLevel = 'info' | 'warn' | 'error';

export interface Logger {
  info(message: string, err?: unknown): void;
  warn(message: string, err?: unknown): void;
  error(message: string, err?: unknown): void;
  /**
   * A `.catch` handler for a failure that's let go on purpose: it's logged as a warning saying `reason`, and the promise
   * settles with undefined.
   */
  ignore(reason: string): (err: unknown) => undefined;
}

/** Where log lines go; the console unless a host or a test says otherwise. */
export type LogSink = (
  level: LogLevel,
  scope: string,
  message: string,
  err?: unknown,
) => void;

const consoleSink: LogSink = (level, scope, message, err) => {
  const line = `[${scope}] ${message}`;
  if (err === undefined) console[level](line);
  else console[level](`${line}:`, err);
};

let sink: LogSink = consoleSink;

/** Sends every logger's lines to `next`, or back to the console when absent. Returns the sink it replaced. */
export function setLogSink(next?: LogSink): LogSink {
  const was = sink;
  sink = next ?? consoleSink;

  return was;
}

export function logger(scope: string): Logger {
  const write = (level: LogLevel) => (message: string, err?: unknown) =>
    sink(level, scope, message, err);

  const warn = write('warn');

  return {
    info: write('info'),
    warn,
    error: write('error'),
    ignore: reason => err => {
      warn(`${reason} failed`, err);

      return undefined;
    },
  };
}
