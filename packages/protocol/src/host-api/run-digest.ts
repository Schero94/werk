import type {CoreEvent, TurnStatus} from '../index.ts';

type ApprovalRequest = Extract<CoreEvent, {type: 'approval.request'}>;

/** Where a thread's latest turn stands, read from its events. */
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
