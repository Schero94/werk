/**
 * A signal that aborts when the caller's does or after `ms`, whichever comes first. A caller's signal is for cancelling,
 * not a replacement for the deadline, so a background call handed one still can't hang forever.
 */
export function withTimeout(
  signal: AbortSignal | undefined,
  ms: number,
): AbortSignal {
  const timeout = AbortSignal.timeout(ms);

  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}
