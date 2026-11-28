import type {McpRequest, McpView} from '@n8n-loop/protocol';
import {useCallback, useEffect, useState} from 'react';

import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

// Kept across mounts so pages like New bot render their server list on the first frame instead of jumping once IPC returns.
let cachedView: McpView | null = null;

/** The MCP view, kept current as servers change. */
export function useMcpView() {
  const [view, setView] = useState<McpView | null>(cachedView);
  const [error, setError] = useState<string | null>(null);

  const send = useCallback(async (req: McpRequest) => {
    const next = await host.mcp(req);
    cachedView = next;
    setView(next);
  }, []);

  /** Sends a request, showing its error instead of throwing; resolves whether it worked. */
  const run = useCallback(
    async (req: McpRequest) => {
      try {
        await send(req);
        setError(null);

        return true;
      } catch (err) {
        setError(ipcErrorMessage(err));

        return false;
      }
    },
    [send],
  );

  useEffect(() => {
    const refresh = () => void send({type: 'mcp.list'}).catch(() => {});

    refresh();

    return host.onMcpChanged(refresh);
  }, [send]);

  return {view, error, send, run};
}
