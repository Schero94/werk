/*
 * Output can hold long runs of blank lines or spaces (padded tables, progress bars), and this runs on every frame while
 * a command streams. So trailing whitespace is found with trimEnd, never a pattern ending in `\s*$` or `\s+$`: the regex
 * engine retries it from every whitespace character, which on 50K of them held the window for over a second per frame.
 */

/**
 * The status run_command appends to its output: "\n\n[exit code 0]" or "\n\n[timed out]"; or, for a command left
 * running in the background, how it ended: "[stopped by you]", "[ended when the app closed]".
 */
const STATUS =
  /\[(exit code (-?\d+|null)|timed out|stopped[^\]\n]*|ended when the app closed)\]$/;

/** How much of the output's end STATUS is looked for in; the longest status is well under it. */
const STATUS_TAIL = 256;

/** The status at the end of a command's output: where it starts, its text, and the exit code when it has one. */
export function statusOf(
  output: string,
): {index: number; label: string; code: string | undefined} | null {
  const trimmed = output.trimEnd();
  const from = Math.max(0, trimmed.length - STATUS_TAIL);
  const match = STATUS.exec(trimmed.slice(from));
  if (!match) return null;

  return {index: from + match.index, label: match[1]!, code: match[2]};
}

/** What a running command's terminal last showed, to continue from. */
export interface Live {
  /** The prompt's directory and command, which the screen starts with. */
  head: string;
  /** The `streamed` count it showed up to. */
  streamed: number;
  /** Whitespace at the end of the output, not written yet since the screen ends at its last printed character. */
  held: string;
  /** The screen shows some output already, so new output follows it rather than the command. */
  body: boolean;
}

/** Where a running command's screen is after showing `output`, or null when it isn't running or didn't stream. */
export function liveAfter(
  head: string,
  output: string,
  streamed: number | undefined,
  running: boolean,
): Live | null {
  if (!running || streamed === undefined) return null;

  return {
    head,
    streamed,
    held: output.slice(output.trimEnd().length),
    body: !/^\s*(\(no output\)\s*)?$/.test(output),
  };
}

/**
 * What to write after `prev` to show `output`, when only new output arrived since, though the start of `output` may
 * have been cut meanwhile: the new part, after the whitespace held back last time, holding back what trails it now.
 * Null when the screen has to be worked out whole: the command changed, it stopped running, nothing was shown yet, or
 * more arrived than `output` still holds.
 */
export function continueLive(
  prev: Live | null,
  head: string,
  output: string,
  streamed: number | undefined,
  running: boolean,
): {write: string; live: Live} | null {
  if (!prev?.body || !running || streamed === undefined || prev.head !== head)
    return null;
  const fresh = streamed - prev.streamed;
  if (fresh <= 0 || fresh > output.length) return null;
  const tail = prev.held + output.slice(-fresh);
  const write = tail.trimEnd();

  return {
    write,
    live: {head, streamed, held: tail.slice(write.length), body: true},
  };
}
