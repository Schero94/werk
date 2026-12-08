import type {Place} from '@n8n-loop/protocol/host-api/inputs';
import type {
  CreateHookInput,
  CreateScriptInput,
  ProjectHook,
  ProjectScript,
  ScriptRunState,
  UpdateHookInput,
  UpdateScriptInput,
} from '@n8n-loop/protocol/host-api/scripts';
import {useCallback, useEffect, useRef, useState} from 'react';

import {local as localApi} from '@/lib/host';

export interface ScriptsApi {
  scripts: ProjectScript[];
  hooks: ProjectHook[];
  runs: Record<string, ScriptRunState>;
  error: string | null;
  available: boolean;
  createScript: (input: CreateScriptInput) => Promise<ProjectScript | null>;
  updateScript: (input: UpdateScriptInput) => Promise<ProjectScript | null>;
  deleteScript: (id: string) => Promise<void>;
  createHook: (input: CreateHookInput) => Promise<ProjectHook | null>;
  updateHook: (input: UpdateHookInput) => Promise<ProjectHook | null>;
  deleteHook: (id: string) => Promise<void>;
  run: (id: string, kind: 'script' | 'hook') => Promise<void>;
  stop: (id: string, kind: 'script' | 'hook') => Promise<void>;
}

/**
 * Project scripts, lifecycle hooks, and their live run state in `place`'s checkout.
 * Subscribes to `onScriptsChanged` for real-time output streaming and updates.
 */
export function useScripts(place: Place | null, active: boolean): ScriptsApi {
  const [scripts, setScripts] = useState<ProjectScript[]>([]);
  const [hooks, setHooks] = useState<ProjectHook[]>([]);
  const [runs, setRuns] = useState<Record<string, ScriptRunState>>({});
  const [error, setError] = useState<string | null>(null);

  const placeRef = useRef(place);
  placeRef.current = place;
  const latest = useRef(0);

  const reload = useCallback(async () => {
    const p = placeRef.current;
    const api = localApi();
    if (!p || p.placement === 'cloud' || !api) return;

    const seq = ++latest.current;

    try {
      const view = await api.listScripts(p);
      if (seq !== latest.current) return;
      setScripts(view.scripts);
      setHooks(view.hooks);
      setRuns(view.runs);
      setError(null);
    } catch (err) {
      if (seq === latest.current) {
        setError(err instanceof Error ? err.message : String(err));
      }
    }
  }, []);

  useEffect(() => {
    setScripts([]);
    setHooks([]);
    setRuns({});
    setError(null);
  }, [place?.projectId, place?.worktreeId, place?.placement]);

  useEffect(() => {
    if (active && place && place.placement !== 'cloud') void reload();
  }, [place?.projectId, place?.worktreeId, place?.placement, active, reload]);

  useEffect(() => {
    const api = localApi();

    if (!active || !api || !place || place.placement === 'cloud') {
      return undefined;
    }

    return api.onScriptsChanged(payload => {
      if (payload.projectId === placeRef.current?.projectId) {
        void reload();
      }
    });
  }, [active, place?.projectId, place?.placement, reload]);

  const createScript = useCallback(
    async (input: CreateScriptInput) => {
      const p = placeRef.current;
      const api = localApi();
      if (!p || !api) return null;

      try {
        const created = await api.createScript(p.projectId, input);
        void reload();

        return created;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));

        return null;
      }
    },
    [reload],
  );

  const updateScript = useCallback(
    async (input: UpdateScriptInput) => {
      const p = placeRef.current;
      const api = localApi();
      if (!p || !api) return null;

      try {
        const updated = await api.updateScript(p.projectId, input);
        void reload();

        return updated;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));

        return null;
      }
    },
    [reload],
  );

  const deleteScript = useCallback(
    async (id: string) => {
      const p = placeRef.current;
      const api = localApi();
      if (!p || !api) return;

      try {
        await api.deleteScript(p.projectId, id);
        void reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [reload],
  );

  const createHook = useCallback(
    async (input: CreateHookInput) => {
      const p = placeRef.current;
      const api = localApi();
      if (!p || !api) return null;

      try {
        const created = await api.createHook(p.projectId, input);
        void reload();

        return created;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));

        return null;
      }
    },
    [reload],
  );

  const updateHook = useCallback(
    async (input: UpdateHookInput) => {
      const p = placeRef.current;
      const api = localApi();
      if (!p || !api) return null;

      try {
        const updated = await api.updateHook(p.projectId, input);
        void reload();

        return updated;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));

        return null;
      }
    },
    [reload],
  );

  const deleteHook = useCallback(
    async (id: string) => {
      const p = placeRef.current;
      const api = localApi();
      if (!p || !api) return;

      try {
        await api.deleteHook(p.projectId, id);
        void reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [reload],
  );

  const run = useCallback(
    async (id: string, kind: 'script' | 'hook') => {
      const p = placeRef.current;
      const api = localApi();
      if (!p || !api) return;

      try {
        await api.runScript(p, {id, kind});
        void reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [reload],
  );

  const stop = useCallback(
    async (id: string, kind: 'script' | 'hook') => {
      const p = placeRef.current;
      const api = localApi();
      if (!p || !api) return;

      try {
        await api.stopScript(p, {id, kind});
        void reload();
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
      }
    },
    [reload],
  );

  return {
    scripts,
    hooks,
    runs,
    error,
    available: Boolean(localApi() && place && place.placement !== 'cloud'),
    createScript,
    updateScript,
    deleteScript,
    createHook,
    updateHook,
    deleteHook,
    run,
    stop,
  };
}
