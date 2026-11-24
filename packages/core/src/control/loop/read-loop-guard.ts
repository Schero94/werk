import {
  LIST_FILES,
  READ_FILE,
  READ_HISTORY,
  SEARCH,
} from '../../shared/tool-names.ts';

/** Built-in inspection tools that only read without changing workspace state. */
const READ_TOOLS: ReadonlySet<string> = new Set([
  READ_FILE,
  SEARCH,
  LIST_FILES,
  READ_HISTORY,
]);

/** What `read_file` returns when no limit is given; see `read-file.ts`. */
const DEFAULT_READ_LINES = 2000;

/** A single tool call from a step, as seen by the guard. */
export interface StepCall {
  tool: string;
  input: unknown;
}

/** Tuning thresholds for the read-loop / no-progress circuit breaker. */
export interface ReadLoopOptions {
  /** Consecutive read-only steps before nudging the model to act. */
  warnAfterSteps?: number;
  /** Consecutive read-only steps before pausing the turn. */
  stopAfterSteps?: number;
  /** Re-reads of lines already read (or repeats of the same search) in the streak before nudging. */
  warnAfterRepeats?: number;
  /** Re-reads of lines already read (or repeats of the same search) in the streak before pausing. */
  stopAfterRepeats?: number;
}

/**
 * Steps are a loose backstop: reading 60 different things in a row is unusual but can be real work. Repeats are the
 * sign of a loop, as paging through a long file never reads the same lines twice.
 */
export const READ_LOOP_DEFAULTS = {
  warnAfterSteps: 40,
  stopAfterSteps: 80,
  warnAfterRepeats: 4,
  stopAfterRepeats: 8,
} as const satisfies Required<ReadLoopOptions>;

export type ReadLoopAction =
  | {kind: 'ok'}
  | {kind: 'warn'; message: string}
  | {kind: 'stop'; reason: string};

type Range = readonly [number, number];

/**
 * Tracks consecutive read-only steps within a single turn and trips when the agent is stuck reading without making
 * progress, above all reading lines it already read. Any step that calls a non-read tool resets the streak.
 */
export class ReadLoopGuard {
  private readonly opts: Required<ReadLoopOptions>;
  private readOnlySteps = 0;
  /** Line ranges read per file in this streak. */
  private ranges = new Map<string, Range[]>();
  /** Re-reads per file path, or per search, in this streak. */
  private repeats = new Map<string, number>();
  private searches = new Set<string>();
  private warned = false;

  constructor(opts: ReadLoopOptions = {}) {
    this.opts = {...READ_LOOP_DEFAULTS, ...opts};
  }

  /** Clears the current streak (e.g. when a user steers the turn or a non-read tool runs). */
  reset(): void {
    this.readOnlySteps = 0;
    this.ranges.clear();
    this.repeats.clear();
    this.searches.clear();
    this.warned = false;
  }

  /**
   * Records one step's tool calls and returns whether the loop looks healthy, should inject a warning note, or should
   * pause the turn.
   */
  record(calls: readonly StepCall[]): ReadLoopAction {
    if (calls.length === 0) return {kind: 'ok'};

    if (!calls.every(c => READ_TOOLS.has(c.tool))) {
      this.reset();

      return {kind: 'ok'};
    }

    this.readOnlySteps++;
    for (const call of calls) this.track(call);

    const top = this.mostRepeated();
    const repeats = top?.count ?? 0;

    if (
      this.readOnlySteps >= this.opts.stopAfterSteps ||
      repeats >= this.opts.stopAfterRepeats
    ) {
      return {kind: 'stop', reason: this.stopReason(top)};
    }

    if (
      !this.warned &&
      (this.readOnlySteps >= this.opts.warnAfterSteps ||
        repeats >= this.opts.warnAfterRepeats)
    ) {
      this.warned = true;

      return {kind: 'warn', message: this.warnMessage(top)};
    }

    return {kind: 'ok'};
  }

  private track(call: StepCall): void {
    if (call.tool === READ_FILE) {
      const read = readFileRange(call.input);
      if (!read) return;
      const seen = this.ranges.get(read.path) ?? [];
      if (seen.some(r => mostlyRead(read.range, r))) this.bump(read.path);
      seen.push(read.range);
      this.ranges.set(read.path, seen);

      return;
    }

    if (call.tool === SEARCH) {
      const key = `search ${JSON.stringify(call.input ?? {})}`;
      if (this.searches.has(key)) this.bump(key);
      this.searches.add(key);
    }
  }

  private bump(key: string): void {
    this.repeats.set(key, (this.repeats.get(key) ?? 0) + 1);
  }

  private mostRepeated(): {key: string; count: number} | undefined {
    let best: {key: string; count: number} | undefined;

    for (const [key, count] of this.repeats) {
      if (!best || count > best.count) best = {key, count};
    }

    return best;
  }

  private repeated(top: {key: string; count: number} | undefined): string {
    if (!top || top.count < this.opts.warnAfterRepeats) return '';

    return top.key.startsWith('search ')
      ? ` You have run the same search ${top.count + 1} times.`
      : ` You have re-read lines of \`${top.key}\` you already read ${top.count} times.`;
  }

  private warnMessage(top: {key: string; count: number} | undefined): string {
    return (
      `You have spent ${this.readOnlySteps} consecutive steps only reading or searching without editing files, running commands, or answering the user.${this.repeated(top)} ` +
      'What you read earlier in this turn is still true: stop re-reading and either make your next edit or action now, or report your findings to the user. The turn will pause for the user if this continues.'
    );
  }

  private stopReason(top: {key: string; count: number} | undefined): string {
    const what =
      top && top.count >= this.opts.stopAfterRepeats
        ? top.key.startsWith('search ')
          ? `ran the same search ${top.count + 1} times`
          : `re-read parts of ${top.key} ${top.count} times`
        : `read for ${this.readOnlySteps} steps in a row`;

    return `Paused: the agent ${what} without editing, running anything or replying. Continue to let it keep going, or send a message to steer it.`;
  }
}

/** The file and 1-based line range a `read_file` call reads. */
function readFileRange(
  input: unknown,
): {path: string; range: Range} | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const {path, offset, limit} = input as {
    path?: unknown;
    offset?: unknown;
    limit?: unknown;
  };

  if (typeof path !== 'string' || path.length === 0) return undefined;
  const start = typeof offset === 'number' && offset > 0 ? offset : 1;
  const count =
    typeof limit === 'number' && limit > 0 ? limit : DEFAULT_READ_LINES;

  return {path, range: [start, start + count - 1]};
}

/** At least half of `next` was read before in `seen`; pages that share a few lines at their edges don't count. */
function mostlyRead(next: Range, seen: Range): boolean {
  const shared = Math.min(next[1], seen[1]) - Math.max(next[0], seen[0]) + 1;

  return shared > 0 && shared * 2 >= next[1] - next[0] + 1;
}
