import {useEffect, useState} from 'react';

import {host} from '@/lib/host';

/**
 * What a cloud thread's machine is doing while it gets ready ("Starting cloud sandbox…", "Cloning app…"), or null. The
 * thread's next event (a tool's output, the model writing) means the machine is up, so that clears it.
 */
export function useCloudProgress(threadId: string | null): string | null {
  const [progress, setProgress] = useState<{
    threadId: string;
    message: string;
  } | null>(null);

  useEffect(() => {
    const offProgress = host.onCloudProgress(p => setProgress(p));
    const offEvent = host.onEvent(e =>
      setProgress(p =>
        p && e.sessionId === p.threadId && e.type !== 'turn.started' ? null : p,
      ),
    );

    return () => {
      offProgress();
      offEvent();
    };
  }, []);

  return progress && progress.threadId === threadId ? progress.message : null;
}
