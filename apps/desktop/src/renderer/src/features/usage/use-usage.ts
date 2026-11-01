import type {UsageReport, Workspace} from '@shared/types';
import {useEffect, useMemo, useState} from 'react';

import {type PricedEntry, priceEntries} from './aggregate';

/**
 * Token use across every thread, priced. Reloads when the workspace changes, which it does as turns start and finish,
 * so today's spend keeps up with the agent. Keeps the last report while a new one loads.
 */
export function useUsage(workspace: Workspace | null) {
  const [report, setReport] = useState<UsageReport | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!workspace) return;
    let live = true;
    // Turns start and finish in bursts; one reload covers the burst.
    const timer = setTimeout(() => {
      window.rokura.getUsage().then(
        r => {
          if (!live) return;
          setReport(r);
          setError(null);
        },
        (err: Error) => live && setError(err.message),
      );
    }, 250);

    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [workspace]);

  const entries = useMemo<PricedEntry[] | null>(
    () => (report ? priceEntries(report) : null),
    [report],
  );

  return {entries, error};
}
