import type {McpCatalog} from '@rokura/protocol';
import {useEffect, useState} from 'react';

/** Catalog matches for `query`, or the entry with `id`; refreshed as registry results and logos arrive. */
export function useMcpCatalog(
  {query, id}: {query?: string; id?: string},
  enabled = true,
) {
  const [catalog, setCatalog] = useState<McpCatalog | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let current = true;
    const refresh = () =>
      void window.rokura
        .mcpCatalog({...(query ? {query} : {}), ...(id ? {id} : {})})
        .then(c => current && setCatalog(c))
        .catch(() => {});

    // Typing shouldn't send a registry search per keystroke.
    const timer = setTimeout(refresh, query ? 250 : 0);
    const off = window.rokura.onMcpChanged(refresh);

    return () => {
      current = false;
      clearTimeout(timer);
      off();
    };
  }, [query, id, enabled]);

  return catalog;
}
