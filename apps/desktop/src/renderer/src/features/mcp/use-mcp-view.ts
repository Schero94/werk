import type {McpRequest, McpView} from '@rokura/protocol';
import {useCallback, useEffect, useState} from 'react';

import {host} from '@/lib/host';
import {ipcErrorMessage} from '@/lib/ipc-error';

/** The MCP view for a project (or the global settings when null), kept current as servers change. */
export function useMcpView(projectId: string | null) {
  const [view, setView] = useState<McpView | null>(null);
  const [error, setError] = useState<string | null>(null);

  const send = useCallback(
    async (req: McpRequest) => setView(await host.mcp(req)),
    [],
  );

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
    const refresh = () =>
      void send({type: 'mcp.list', ...(projectId ? {projectId} : {})}).catch(
        () => {},
      );

    refresh();

    return host.onMcpChanged(refresh);
  }, [send, projectId]);

  return {view, error, send, run};
}
