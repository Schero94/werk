import type {BotsView} from '@n8n-loop/protocol/host-api/bots';
import {useEffect, useMemo, useState} from 'react';

import {host} from '@/lib/host';

/** Every bot, kept current as the host pushes changes. */
export function useBots(): BotsView | null {
  const [view, setView] = useState<BotsView | null>(null);

  useEffect(() => {
    let live = true;
    const refresh = () =>
      void host
        .listBots()
        .then(v => live && setView(v))
        .catch((err: unknown) => console.error(err));

    refresh();
    const off = host.onBotsChanged(refresh);

    return () => {
      live = false;
      off();
    };
  }, []);

  return view;
}

/** The projects that are bots' places, which project lists leave out. Stable while the bots don't change. */
export function useBotProjectIds(view: BotsView | null): ReadonlySet<string> {
  return useMemo(() => new Set(view?.bots.map(b => b.projectId) ?? []), [view]);
}
