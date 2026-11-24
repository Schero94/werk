import {useEffect, useRef} from 'react';

/** The stop in front and the one it was switched to from, if closing it should go back there. */
export interface Front {
  stop: string;
  from?: string;
}

/**
 * The front after `stop` comes in front. Switching to it remembers where it came from; landing on it because the one
 * in front (`closed`) closed doesn't, so only the first close goes back and later ones take a neighbour, as in a browser.
 */
export function moveFront(
  was: Front | undefined,
  stop: string,
  closed: string | null,
): Front {
  if (was?.stop === stop) return was;

  return was && was.stop !== closed ? {stop, from: was.stop} : {stop};
}

/** The stop to show after closing `closing`: the one it was switched to from, while that's still open. */
export function returnStop(
  front: Front | undefined,
  closing: string,
  open: readonly string[],
): string | undefined {
  if (front?.stop !== closing || !front.from) return undefined;

  return open.includes(front.from) ? front.from : undefined;
}

/**
 * Where the thread's stop in front (the chat, a tab or a page) was switched to from, kept per thread (or per new
 * thread's page), so closing it goes back there once, wherever it sits in the strip.
 */
export function useRecentStops(key: string | null, front: string) {
  const fronts = useRef(new Map<string, Front>());
  const closed = useRef<string | null>(null);

  useEffect(() => {
    if (!key) return;
    fronts.current.set(
      key,
      moveFront(fronts.current.get(key), front, closed.current),
    );

    closed.current = null;
  }, [key, front]);

  return {
    /** The stop to show once `closing` closes, among those `open`; none leaves the neighbour to take its place. */
    before: (closing: string, open: readonly string[]) =>
      key ? returnStop(fronts.current.get(key), closing, open) : undefined,
    /** Marks the stop in front as closing, so the one that takes its place doesn't go back to it. */
    closing: (stop: string) => {
      closed.current = stop;
    },
  };
}
