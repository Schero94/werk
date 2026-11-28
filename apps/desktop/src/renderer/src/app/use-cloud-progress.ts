import type {
  CloudProgressEvent,
  CloudProgressStage,
} from '@n8n-loop/protocol/host-api/types';
import {useEffect, useState} from 'react';

import {host} from '@/lib/host';

export interface CloudProgressState {
  threadId: string;
  message: string;
  stage?: CloudProgressStage;
  detail?: string;
  step?: number;
  totalSteps?: number;
  /** Distinct stages seen during this startup sequence, in order, so the UI can show completed vs active steps. */
  seenStages: CloudProgressStage[];
  startedAt: number;
}

/**
 * Structured state of what a cloud thread's machine is doing while it gets ready ("Waking cloud sandbox…",
 * "Connecting to cloud sandbox…", "Cloning app…"), or null. Cleared when the host sends an empty message
 * (sandbox ready or failed) or when the thread emits its next event.
 */
export function useCloudProgress(
  threadId: string | null,
): CloudProgressState | null {
  const [progress, setProgress] = useState<CloudProgressState | null>(null);

  useEffect(() => {
    const offProgress = host.onCloudProgress((p: CloudProgressEvent) =>
      setProgress(prev => {
        if (!p.message) {
          return prev && prev.threadId === p.threadId ? null : prev;
        }

        const sameRun = prev && prev.threadId === p.threadId;
        const prevStages = sameRun ? prev.seenStages : [];
        const seenStages =
          p.stage && !prevStages.includes(p.stage)
            ? [...prevStages, p.stage]
            : prevStages;

        return {
          threadId: p.threadId,
          message: p.message,
          stage: p.stage,
          detail: p.detail,
          step: p.step,
          totalSteps: p.totalSteps,
          seenStages,
          startedAt: sameRun ? prev.startedAt : Date.now(),
        };
      }),
    );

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

  return progress && progress.threadId === threadId ? progress : null;
}
