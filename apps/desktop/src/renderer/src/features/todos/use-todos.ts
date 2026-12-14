import type {
  TodoCreateInput,
  TodoItem,
  TodoPostCommentResult,
  TodoSourceId,
  TodoSourceStatus,
  TodoSourceUpdateInput,
  TodosSnapshot,
  TodoUpdateInput,
} from '@n8n-loop/protocol/host-api/todos';
import {useCallback, useEffect, useMemo, useState} from 'react';

import {host} from '@/lib/host';

export type TodosView = 'today' | 'all' | `source:${TodoSourceId}`;

export interface TodosState {
  snapshot: TodosSnapshot | null;
  loading: boolean;
  error: string | null;
  view: TodosView;
  setView: (view: TodosView) => void;
  sourcesOpen: boolean;
  setSourcesOpen: (open: boolean) => void;
  needsCount: number;
  todayCount: number;
  allCount: number;
  refresh: () => Promise<void>;
  sync: (source?: TodoSourceId) => Promise<void>;
  create: (input: TodoCreateInput) => Promise<TodoItem>;
  update: (input: TodoUpdateInput) => Promise<TodoItem>;
  remove: (id: string) => Promise<void>;
  runInLoop: (
    id: string,
    projectId?: string,
    forceNew?: boolean,
  ) => Promise<TodoItem>;
  reply: (id: string, text: string) => Promise<TodoItem>;
  moveThread: (id: string, targetProjectId: string) => Promise<TodoItem>;
  unlinkThread: (id: string) => Promise<TodoItem>;
  postComment: (id: string, body: string) => Promise<TodoPostCommentResult>;
  updateSource: (input: TodoSourceUpdateInput) => Promise<TodoSourceStatus>;
}

export function useTodos(enabled: boolean): TodosState {
  const [snapshot, setSnapshot] = useState<TodosSnapshot | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);
  const [view, setView] = useState<TodosView>('today');
  const [sourcesOpen, setSourcesOpen] = useState(false);

  const refresh = useCallback(async () => {
    if (!enabled) return;

    try {
      const next = await host.todosSnapshot();
      setSnapshot(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;

    const load = () => {
      void host
        .todosSnapshot()
        .then(next => {
          if (cancelled) return;
          setSnapshot(next);
          setError(null);
        })
        .catch(err => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : String(err));
        })
        .finally(() => {
          if (!cancelled) setLoading(false);
        });
    };

    load();
    const unsub = host.onTodosChanged(load);

    return () => {
      cancelled = true;
      unsub();
    };
  }, [enabled]);

  const sync = useCallback(async (source?: TodoSourceId) => {
    try {
      const next = await host.todosSync(source);
      setSnapshot(next);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const create = useCallback(
    async (input: TodoCreateInput) => {
      const item = await host.todosCreate(input);
      void refresh();

      return item;
    },
    [refresh],
  );

  const update = useCallback(
    async (input: TodoUpdateInput) => {
      const item = await host.todosUpdate(input);
      void refresh();

      return item;
    },
    [refresh],
  );

  const remove = useCallback(
    async (id: string) => {
      await host.todosDelete(id);
      void refresh();
    },
    [refresh],
  );

  const runInLoop = useCallback(
    async (id: string, projectId?: string, forceNew?: boolean) => {
      const item = await host.todosRunInLoop(id, projectId, forceNew);
      void refresh();

      return item;
    },
    [refresh],
  );

  const reply = useCallback(
    async (id: string, text: string) => {
      const item = await host.todosReply(id, text);
      void refresh();

      return item;
    },
    [refresh],
  );

  const moveThread = useCallback(
    async (id: string, targetProjectId: string) => {
      const item = await host.todosMoveThread(id, targetProjectId);
      void refresh();

      return item;
    },
    [refresh],
  );

  const unlinkThread = useCallback(
    async (id: string) => {
      const item = await host.todosUnlinkThread(id);
      void refresh();

      return item;
    },
    [refresh],
  );

  const postComment = useCallback(async (id: string, body: string) => {
    return host.todosPostComment(id, body);
  }, []);

  const updateSource = useCallback(
    async (input: TodoSourceUpdateInput) => {
      const status = await host.todosUpdateSource(input);
      void refresh();

      return status;
    },
    [refresh],
  );

  const {needsCount, todayCount, allCount} = useMemo(() => {
    const tasks = snapshot?.tasks ?? [];
    const open = tasks.filter(t => !t.completed && !t.dismissed);
    const needs = open.filter(
      t =>
        t.thread?.state === 'needs-input' ||
        t.thread?.state === 'review' ||
        t.thread?.state === 'failed',
    ).length;

    const today = open.filter(
      t =>
        t.plannedFor === 'today' ||
        t.thread?.state === 'needs-input' ||
        t.thread?.state === 'review' ||
        t.thread?.state === 'running',
    ).length;

    return {needsCount: needs, todayCount: today, allCount: open.length};
  }, [snapshot]);

  return {
    snapshot,
    loading,
    error,
    view,
    setView,
    sourcesOpen,
    setSourcesOpen,
    needsCount,
    todayCount,
    allCount,
    refresh,
    sync,
    create,
    update,
    remove,
    runInLoop,
    reply,
    moveThread,
    unlinkThread,
    postComment,
    updateSource,
  };
}
