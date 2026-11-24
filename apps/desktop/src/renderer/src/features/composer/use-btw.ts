import type {BtwEvent} from '@n8n-loop/protocol/host-api/types';
import {useCallback, useEffect, useRef, useState} from 'react';

import {host} from '@/lib/host';

export interface BtwState {
  id: string;
  question: string;
  answer: string;
  status: 'streaming' | 'done' | 'error';
  error?: string;
}

/**
 * Matches `/btw <question>` at the start of a composer message (case-insensitive).
 * Returns the trimmed question, or `null` when the text is a normal message.
 */
export function parseBtw(text: string): string | null {
  const m = /^\/btw(?:\s+([\s\S]*))?$/i.exec(text.trim());
  if (!m) return null;
  const question = (m[1] ?? '').trim();

  return question.length > 0 ? question : null;
}

function applyEvent(cur: BtwState, event: BtwEvent): BtwState {
  if (event.type === 'delta') return {...cur, answer: cur.answer + event.text};
  if (event.type === 'done') return {...cur, status: 'done'};

  return {...cur, status: 'error', error: event.message};
}

/**
 * Ephemeral `/btw` side-question state, kept per thread in memory only (never saved to the transcript).
 */
export function useBtw(threadId: string | null) {
  const [byThread, setByThread] = useState<Record<string, BtwState>>({});
  /** Events that arrived before `askBtw`'s invoke returned its `id`, keyed by `${threadId}:${id}`. */
  const early = useRef(new Map<string, BtwEvent[]>());

  useEffect(() => {
    return host.onBtwEvent((event: BtwEvent) => {
      setByThread(prev => {
        const cur = prev[event.threadId];

        if (cur && cur.id === event.id) {
          return {...prev, [event.threadId]: applyEvent(cur, event)};
        }

        // If a request is still waiting for its id from the host, buffer the event until it resolves.
        if (cur?.id.startsWith('pending:')) {
          const key = `${event.threadId}:${event.id}`;
          const list = early.current.get(key) ?? [];
          list.push(event);
          early.current.set(key, list);
        }

        return prev;
      });
    });
  }, []);

  const ask = useCallback(
    (question: string) => {
      if (!threadId) return;
      const pendingId = `pending:${Date.now()}:${Math.random()}`;
      setByThread(prev => ({
        ...prev,
        [threadId]: {
          id: pendingId,
          question,
          answer: '',
          status: 'streaming',
        },
      }));

      void host
        .askBtw(threadId, question)
        .then(id => {
          const key = `${threadId}:${id}`;
          const buffered = early.current.get(key);
          early.current.delete(key);

          setByThread(prev => {
            const cur = prev[threadId];
            if (!cur || cur.id !== pendingId) return prev;
            let next: BtwState = {...cur, id};

            if (buffered) {
              for (const ev of buffered) next = applyEvent(next, ev);
            }

            return {...prev, [threadId]: next};
          });
        })
        .catch((err: unknown) => {
          const message =
            err instanceof Error ? err.message : 'Could not answer question.';

          setByThread(prev => {
            const cur = prev[threadId];
            if (!cur || cur.id !== pendingId) return prev;

            return {
              ...prev,
              [threadId]: {...cur, status: 'error', error: message},
            };
          });
        });
    },
    [threadId],
  );

  const dismiss = useCallback(() => {
    if (!threadId) return;
    setByThread(prev => {
      if (!(threadId in prev)) return prev;
      const next = {...prev};
      delete next[threadId];

      return next;
    });

    void host.cancelBtw(threadId).catch(() => {});
  }, [threadId]);

  const current = threadId ? (byThread[threadId] ?? null) : null;

  return {btw: current, ask, dismiss};
}
