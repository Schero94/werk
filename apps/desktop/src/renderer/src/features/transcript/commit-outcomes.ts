import type {Item} from './transcript-reducer';

/** What became of a commit request, read from the agent's `git commit` and `git push` calls after it. */
export interface CommitOutcome {
  status: 'pending' | 'committed' | 'failed';
  message?: string;
  /** The short hash git printed, e.g. "a3f9c1e". */
  hash?: string;
  pushed?: boolean;
}

/** For each commit request in `items`, by its id, what the agent's calls up to the next user message did with it. */
export function commitOutcomes(items: Item[]): Map<string, CommitOutcome> {
  const outcomes = new Map<string, CommitOutcome>();
  let current: CommitOutcome | null = null;

  for (const item of items) {
    if (item.kind === 'user') {
      // A message steered into the turn doesn't end the request it's working on.
      if (item.steered) continue;
      current = item.intent?.kind === 'commit' ? {status: 'pending'} : null;
      if (current) outcomes.set(item.id, current);
      continue;
    }

    if (!current || item.kind !== 'tool' || item.tool !== 'run_command')
      continue;
    const command = commandOf(item.input);

    if (/\bgit\s+commit\b/.test(command)) {
      const message = commitMessage(command);
      if (message) current.message = message;

      if (item.status === 'ok') {
        current.status = 'committed';
        current.hash =
          item.output.match(
            /^\[[^\]\s]+(?: \([^)]*\))? ([0-9a-f]{7,})\]/m,
          )?.[1] ?? current.hash;
      } else if (item.status === 'error' && current.status !== 'committed') {
        current.status = 'failed';
      }
    }

    if (/\bgit\s+push\b/.test(command) && item.status === 'ok')
      current.pushed = true;
  }

  return outcomes;
}

function commandOf(input: unknown): string {
  const c =
    input && typeof input === 'object'
      ? (input as {command?: unknown}).command
      : undefined;

  return typeof c === 'string' ? c : '';
}

/** The message a `git commit` command sets: its `-m` parts joined as git joins them, or a heredoc's text. */
function commitMessage(command: string): string | undefined {
  const heredoc = command.match(/<<-?\s*['"]?(\w+)['"]?\n([\s\S]*?)\n\s*\1\b/);
  if (heredoc) return heredoc[2]!.trim();
  const parts: string[] = [];
  const re =
    /(?:^|\s)(?:-m|--message)(?:\s+|=)("((?:[^"\\]|\\.)*)"|'([^']*)'|(\S+))/g;

  for (const m of command.matchAll(re)) {
    const text =
      m[2] !== undefined
        ? m[2].replace(/\\(["\\$`])/g, '$1')
        : (m[3] ?? m[4] ?? '');

    parts.push(text.trim());
  }

  return parts.length ? parts.join('\n\n') : undefined;
}
