import type {AgentSession} from '@n8n-loop/protocol/host-api/agent-sessions';
import type {Place} from '@n8n-loop/protocol/host-api/inputs';
import {useCallback, useEffect, useRef, useState} from 'react';

import {local as localApi} from '@/lib/host';

export interface AgentSessionsApi {
  sessions: AgentSession[];
  loading: boolean;
  /** Null once the host has answered at least once. */
  error: string | null;
  reload: () => Promise<void>;
}

/** Past Claude Code and Codex sessions for `place`, scoped to its checkout or every session on the machine. */
export function useAgentSessions(
  place: Place | null,
  scope: 'checkout' | 'all',
  active: boolean,
): AgentSessionsApi {
  const [sessions, setSessions] = useState<AgentSession[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const placeRef = useRef(place);
  placeRef.current = place;
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const p = placeRef.current;
    const api = localApi();
    if (!p || !api) return;

    const id = ++latest.current;
    setLoading(true);

    try {
      const next = await api.listAgentSessions(p, scope);
      // A later scan (another checkout or scope) has the say.
      if (id !== latest.current) return;
      setSessions(next);
      setError(null);
    } catch (err) {
      if (id === latest.current)
        setError(err instanceof Error ? err.message : String(err));
    } finally {
      if (id === latest.current) setLoading(false);
    }
  }, [scope]);

  // Another checkout's sessions aren't shown, or resumed, while this one's load.
  useEffect(() => {
    setSessions([]);
  }, [place]);

  useEffect(() => {
    if (active) void reload();
  }, [place, active, scope, reload]);

  return {sessions, loading, error, reload};
}
