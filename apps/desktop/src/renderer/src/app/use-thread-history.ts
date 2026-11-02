import {useEffect, useState} from 'react';

import {host} from '@/lib/host';

const LIMIT = 50;

/** The threads opened so far, so the top bar's back and forward buttons can step between them like a browser. */
export function useThreadHistory(
  threadId: string | null,
  exists: (id: string) => boolean,
) {
  const [{stack, index}, setState] = useState<{stack: string[]; index: number}>(
    {stack: [], index: -1},
  );

  // Opening a thread adds it after the current entry, dropping anything ahead; stepping back or forward lands on the
  // entry already marked current, so it adds nothing.
  useEffect(() => {
    if (!threadId) return;
    setState(s => {
      if (s.stack[s.index] === threadId) return s;
      const next = [...s.stack.slice(0, s.index + 1), threadId].slice(-LIMIT);

      return {stack: next, index: next.length - 1};
    });
  }, [threadId]);

  // On a new, unsaved thread the current entry is the thread left behind, so back returns to it.
  const onCurrent = threadId !== null && stack[index] === threadId;

  const find = (from: number, step: 1 | -1) => {
    for (let i = from; i >= 0 && i < stack.length; i += step)
      if (exists(stack[i]!)) return i;

    return -1;
  };

  const backIndex = find(onCurrent ? index - 1 : index, -1);
  const forwardIndex = find(index + 1, 1);

  const go = (i: number) => {
    if (i < 0) return;
    setState(s => ({...s, index: i}));
    void host.openThread(stack[i]!);
  };

  return {
    canGoBack: backIndex >= 0,
    canGoForward: forwardIndex >= 0,
    back: () => go(backIndex),
    forward: () => go(forwardIndex),
  };
}
