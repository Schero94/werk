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

/** A single tool call from a step, as seen by the guard. */
export interface StepCall {
  tool: string;
  input: unknown;
}

/** Tuning thresholds for the read-loop / no-progress circuit breaker. */
export interface ReadLoopOptions {
  /** Consecutive read-only steps before nudging the model to act. */
  warnAfterSteps?: number;
  /** Consecutive read-only steps before stopping the turn. */
  stopAfterSteps?: number;
  /** Repeated reads of the same file path in the streak before nudging. */
  warnAfterFileRepeats?: number;
  /** Repeated reads of the same file path in the streak before stopping. */
  stopAfterFileRepeats?: number;
}

export const READ_LOOP_DEFAULTS = {
  warnAfterSteps: 20,
  stopAfterSteps: 35,
  warnAfterFileRepeats: 6,
  stopAfterFileRepeats: 10,
} as const satisfies Required<ReadLoopOptions>;

export type ReadLoopAction =
  | {kind: 'ok'}
  | {kind: 'warn'; message: string}
  | {kind: 'stop'; reason: string};

/**
 * Tracks consecutive read-only steps within a single turn and trips when the agent is stuck reading without making
 * progress (especially re-reading the same files). Any step that calls a non-read tool resets the streak.
 */
export class ReadLoopGuard {
  private readonly opts: Required<ReadLoopOptions>;
  private readOnlySteps = 0;
  private fileReads = new Map<string, number>();
  private warned = false;

  constructor(opts: ReadLoopOptions = {}) {
    this.opts = {...READ_LOOP_DEFAULTS, ...opts};
  }

  /** Clears the current streak (e.g. when a user steers the turn or a non-read tool runs). */
  reset(): void {
    this.readOnlySteps = 0;
    this.fileReads.clear();
    this.warned = false;
  }

  /**
   * Records one step's tool calls and returns whether the loop looks healthy, should inject a warning note, or should
   * stop the turn.
   */
  record(calls: readonly StepCall[]): ReadLoopAction {
    if (calls.length === 0) return {kind: 'ok'};

    if (!calls.every(c => READ_TOOLS.has(c.tool))) {
      this.reset();

      return {kind: 'ok'};
    }

    this.readOnlySteps++;

    for (const call of calls) {
      if (call.tool !== READ_FILE) continue;
      const p = readFilePath(call.input);
      if (p) this.fileReads.set(p, (this.fileReads.get(p) ?? 0) + 1);
    }

    const top = this.mostReadFile();
    const hitStopSteps = this.readOnlySteps >= this.opts.stopAfterSteps;
    const hitStopRepeats =
      top !== undefined && top.count >= this.opts.stopAfterFileRepeats;

    if (hitStopSteps || hitStopRepeats) {
      return {
        kind: 'stop',
        reason: this.stopReason(top),
      };
    }

    const hitWarnSteps = this.readOnlySteps >= this.opts.warnAfterSteps;
    const hitWarnRepeats =
      top !== undefined && top.count >= this.opts.warnAfterFileRepeats;

    if (!this.warned && (hitWarnSteps || hitWarnRepeats)) {
      this.warned = true;

      return {
        kind: 'warn',
        message: this.warnMessage(top),
      };
    }

    return {kind: 'ok'};
  }

  private mostReadFile(): {path: string; count: number} | undefined {
    let best: {path: string; count: number} | undefined;

    for (const [p, count] of this.fileReads) {
      if (!best || count > best.count) best = {path: p, count};
    }

    return best;
  }

  private warnMessage(top: {path: string; count: number} | undefined): string {
    const repeated =
      top && top.count >= this.opts.warnAfterFileRepeats
        ? ` You have read \`${top.path}\` ${top.count} times in this streak.`
        : '';

    return (
      `You have spent ${this.readOnlySteps} consecutive steps only reading or searching without editing files, running commands, or answering the user.${repeated} ` +
      'Stop re-reading and either make your next edit/action now or report your findings to the user. The turn will stop automatically if this continues.'
    );
  }

  private stopReason(top: {path: string; count: number} | undefined): string {
    if (top && top.count >= this.opts.stopAfterFileRepeats) {
      return `Stopped: the agent appeared stuck in a read loop (read ${top.path} ${top.count} times across ${this.readOnlySteps} read-only steps without making edits or running commands).`;
    }

    return `Stopped: the agent appeared stuck in a read loop (${this.readOnlySteps} consecutive read-only steps without making edits, running commands, or replying).`;
  }
}

function readFilePath(input: unknown): string | undefined {
  if (!input || typeof input !== 'object') return undefined;
  const p = (input as {path?: unknown}).path;

  return typeof p === 'string' && p.length > 0 ? p : undefined;
}
