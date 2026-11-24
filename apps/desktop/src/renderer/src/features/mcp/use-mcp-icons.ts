import {createContext, useEffect, useState} from 'react';

import {host} from '@/lib/host';

/** Server logos by name. */
export const McpIconsContext = createContext<Record<string, string>>({});

export function useMcpIcons(): Record<string, string> {
  const [icons, setIcons] = useState<Record<string, string>>({});
  useEffect(() => {
    const refresh = () =>
      void host
        .mcp({type: 'mcp.list'})
        .then(view =>
          setIcons(
            Object.fromEntries(
              view.servers.flatMap(s => (s.icon ? [[s.name, s.icon]] : [])),
            ),
          ),
        )
        .catch(() => {});

    refresh();

    return host.onMcpChanged(refresh);
  }, []);

  return icons;
}
