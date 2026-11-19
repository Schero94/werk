import {type CoreEvent, isSteered} from '@n8n-loop/protocol';

import type {History, ThreadData} from '../stores/workspace-store';

/**
 * A thread's conversation cut after its first `turns` turns, for a new thread with id `forkId` to continue from.
 * Events are renamed to the new thread, so its transcript and attachments resolve there.
 */
export function forkThreadData(
  data: ThreadData,
  turns: number,
  forkId: string,
): ThreadData {
  if (!Number.isInteger(turns) || turns < 1)
    throw new Error('Pick a message to fork from.');

  return {
    events: forkEvents(data.events, turns, forkId),
    history: forkHistory(data.history, data.events, turns),
  };
}

function forkEvents(
  events: readonly CoreEvent[],
  turns: number,
  forkId: string,
): CoreEvent[] {
  let finished = 0;
  const end = events.findIndex(
    e => e.type === 'turn.finished' && ++finished === turns,
  );

  if (end === -1) throw new Error("That message hasn't finished yet.");

  return events
    .slice(0, end + 1)
    .map(e => ({...structuredClone(e), sessionId: forkId}));
}

/**
 * Each turn starts with exactly one user message, so the history is cut before the next turn's. Messages the user steered
 * a turn with belong to that turn.
 */
function forkHistory(
  history: History,
  events: readonly CoreEvent[],
  turns: number,
): History {
  const userIndexes = history.flatMap((m, i) =>
    m.role === 'user' && !isSteered(m) ? [i] : [],
  );

  const started = events.filter(e => e.type === 'turn.started').length;
  // A turn that failed before its message reached the model leaves no user message, so turns can't be matched up.
  if (userIndexes.length !== started)
    throw new Error("This thread's history can't be matched to its messages.");
  const end = userIndexes[turns] ?? history.length;

  return structuredClone(history.slice(0, end));
}
