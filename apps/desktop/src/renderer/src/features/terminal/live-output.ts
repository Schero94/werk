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
    held: /\s*$/.exec(output)![0],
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
  const write = tail.replace(/\s+$/, '');

  return {
    write,
    live: {head, streamed, held: tail.slice(write.length), body: true},
  };
}
