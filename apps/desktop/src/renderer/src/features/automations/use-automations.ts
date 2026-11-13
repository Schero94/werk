import type {AutomationsView} from '@n8n-loop/protocol/host-api/automations';
import {useEffect, useState} from 'react';

import {host} from '@/lib/host';

/** Every automation and its recent runs, kept current as the host pushes changes. */
export function useAutomations(): AutomationsView | null {
  const [view, setView] = useState<AutomationsView | null>(null);

  useEffect(() => {
    let live = true;
    const refresh = () =>
      void host
        .listAutomations()
        .then(v => live && setView(v))
        .catch((err: unknown) => console.error(err));

    refresh();
    const off = host.onAutomationsChanged(refresh);

    return () => {
      live = false;
      off();
    };
  }, []);

  return view;
}
