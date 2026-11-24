import type {MemoryLearned} from '@n8n-loop/protocol';
import {useCallback, useEffect, useState} from 'react';

import {host} from '@/lib/host';

/** What the thread taught long-term memory so far, kept current as memory changes; empty without a thread. */
export function useLearned(threadId: string | null): MemoryLearned[] {
  const [learned, setLearned] = useState<MemoryLearned[]>([]);

  const load = useCallback(() => {
    if (!threadId) {
      setLearned([]);

      return () => {};
    }

    let live = true;
    host
      .memoryLearned(threadId)
      .then(next => live && setLearned(next))
      .catch(() => live && setLearned([]));

    return () => {
      live = false;
    };
  }, [threadId]);

  useEffect(() => {
    let cancel = load();
    const off = host.onMemoryChanged(() => {
      cancel();
      cancel = load();
    });

    return () => {
      cancel();
      off();
    };
  }, [load]);

  return learned;
}
