/**
 * Parsers for git's machine-readable output, kept apart from the code that runs git so they can be tested on strings.
 * The status and commit parsers (`porcelainNames`, `textNumstat`) still live in thread-commit.ts.
 */

/** Lines added and removed in a file. */
export interface LineCounts {
  additions: number;
  deletions: number;
}

/** `git log --format` for {@link parseLog}: hash, subject, author and commit time, one record each. */
export const LOG_FORMAT = '--format=%H%x1f%s%x1f%an%x1f%ct%x1e';

/** A commit as {@link LOG_FORMAT} prints it. */
export interface LogRecord {
  hash: string;
  subject: string;
  author: string;
  /** Seconds since the epoch; 0 when git printed none. */
  time: number;
}

/** The commits in `git log` output written with {@link LOG_FORMAT}, newest first. */
export function parseLog(out: string): LogRecord[] {
  return out.split('\x1e').flatMap(record => {
    const [hash, subject = '', author = '', time] = record.trim().split('\x1f');

    return hash ? [{hash, subject, author, time: Number(time) || 0}] : [];
  });
}

/** `git diff --numstat -z` output as line counts by path relative to where git ran. Binary files count 0. */
export function parseNumstat(out: string): Map<string, LineCounts> {
  const counts = new Map<string, LineCounts>();

  for (const entry of out.split('\0')) {
    const [added, removed, rel] = entry.split('\t');
    // Binary files show "-".
    if (rel)
      counts.set(rel, {
        additions: Number(added) || 0,
        deletions: Number(removed) || 0,
      });
  }

  return counts;
}

/** How many lines a text has; a final newline doesn't start another. */
export function lineCount(text: string): number {
  return text === ''
    ? 0
    : text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

/**
 * Lines added and removed since HEAD; a file git doesn't track is all additions, a missing one all deletions, and an
 * unchanged one, which git's numstat leaves out, none.
 */
export function lineCounts(
  original: string,
  modified: string,
  counted: LineCounts | undefined,
): LineCounts {
  if (original === '') return {additions: lineCount(modified), deletions: 0};
  if (modified === '') return {additions: 0, deletions: lineCount(original)};

  return counted ?? {additions: 0, deletions: 0};
}
