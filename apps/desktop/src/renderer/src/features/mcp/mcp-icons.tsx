import {PlugIcon} from 'lucide-react';
import {createContext, useContext, useEffect, useState} from 'react';

import {host} from '@/lib/host';
import {cn} from '@/lib/utils';

/** Server logos by name, for the servers the current project can use. */
export const McpIconsContext = createContext<Record<string, string>>({});

export function useMcpIcons(
  projectId: string | undefined,
): Record<string, string> {
  const [icons, setIcons] = useState<Record<string, string>>({});
  useEffect(() => {
    if (!projectId) return;
    const refresh = () =>
      void host
        .mcp({type: 'mcp.list', projectId})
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
  }, [projectId]);

  return icons;
}

/** A server's logo at text size, or a plug when it has none. */
export function McpLogo({
  server,
  size = 14,
  className,
}: {
  server: string;
  size?: number;
  className?: string;
}) {
  const icon = useContext(McpIconsContext)[server];
  const [broken, setBroken] = useState(false);
  if (!icon || broken)
    return (
      <PlugIcon
        size={size - 2}
        className={cn('shrink-0 opacity-70', className)}
      />
    );

  return (
    <img
      src={icon}
      alt=""
      width={size}
      height={size}
      onError={() => setBroken(true)}
      className={cn(
        'shrink-0 rounded-[4px] object-cover ring-1 ring-black/5',
        className,
      )}
    />
  );
}
