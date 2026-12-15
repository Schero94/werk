import type {Item} from './transcript-reducer';

/** What became of a conflict-resolution request, read from the agent's git calls after it. */
export interface ResolveOutcome {
  status: 'pending' | 'resolved' | 'aborted' | 'failed';
  operation?: 'merge' | 'rebase';
  /** The short commit hash git printed when finishing a merge, e.g. "a3f9c1e". */
  hash?: string;
}

/** For each conflict-resolution request in `items`, by its id, what the agent's calls up to the next user message did. */
export function resolveOutcomes(items: Item[]): Map<string, ResolveOutcome> {
  const outcomes = new Map<string, ResolveOutcome>();
  let current: ResolveOutcome | null = null;

  for (const item of items) {
    if (item.kind === 'user') {
      // A message steered into the turn doesn't end the request it's working on.
      if (item.steered) continue;
      current =
        item.intent?.kind === 'resolve'
          ? {
              status: 'pending',
              ...(item.intent.operation
                ? {operation: item.intent.operation}
                : {}),
            }
          : null;

      if (current) outcomes.set(item.id, current);
      continue;
    }

    if (!current || item.kind !== 'tool') continue;
    const command = commandOf(item.tool, item.input);
    if (!command) continue;

    if (!current.operation) {
      if (
        /\bgit\s+rebase\b/.test(command) ||
        /rebase in progress/i.test(item.output)
      ) {
        current.operation = 'rebase';
      } else if (
        /\bgit\s+merge\b/.test(command) ||
        /still merging|fix conflicts and run "git commit"/i.test(item.output)
      ) {
        current.operation = 'merge';
      }
    }

    const abort = command.match(/\bgit\s+(merge|rebase)\s+--abort\b/);

    if (abort) {
      current.operation = abort[1] as 'merge' | 'rebase';
      if (item.status === 'ok') current.status = 'aborted';
      continue;
    }

    if (/\bgit\s+rebase\s+--continue\b/.test(command)) {
      current.operation = 'rebase';

      if (item.status === 'ok' && !/\bCONFLICT\b/.test(item.output)) {
        current.status = 'resolved';
      } else if (item.status === 'error' && current.status !== 'resolved') {
        current.status = 'failed';
      }

      continue;
    }

    if (/\bgit\s+(?:merge\s+--continue|commit)\b/.test(command)) {
      if (/\bgit\s+merge\s+--continue\b/.test(command))
        current.operation = 'merge';

      if (item.status === 'ok') {
        current.status = 'resolved';
        current.hash =
          item.output.match(
            /^\[[^\]\s]+(?: \([^)]*\))? ([0-9a-f]{7,})\]/m,
          )?.[1] ?? current.hash;
      } else if (item.status === 'error' && current.status !== 'resolved') {
        current.status = 'failed';
      }
    }
  }

  return outcomes;
}

function commandOf(tool: string, input: unknown): string {
  if (!input || typeof input !== 'object') return '';

  if (tool === 'run_command') {
    const c = (input as {command?: unknown}).command;

    return typeof c === 'string' ? c : '';
  }

  if (tool === 'run_script') {
    const c = (input as {code?: unknown}).code;

    return typeof c === 'string' ? c : '';
  }

  return '';
}
