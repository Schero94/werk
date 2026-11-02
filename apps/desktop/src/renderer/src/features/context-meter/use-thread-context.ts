import {isSteered} from '@rokura/protocol';
import type {
  ContextMessage,
  ThreadContext,
} from '@rokura/protocol/host-api/types';
import {useCallback, useEffect, useMemo, useRef, useState} from 'react';

import {host} from '@/lib/host';

import {typedText} from './context-model';

export interface Step {
  /** Index in `messages` of the assistant message this model call produced. */
  reply: number;
}

export interface Turn {
  /** Index in `messages` of the user message that started the turn. */
  user: number;
  steps: Step[];
}

/**
 * Each user message starts a turn, except one the user steered a running turn with; each assistant message after it is
 * one model call.
 */
export function turnsOf(messages: ContextMessage[]): Turn[] {
  const turns: Turn[] = [];
  messages.forEach((m, i) => {
    if (m.role === 'user' && !isSteered(m)) turns.push({user: i, steps: []});
    else if (m.role === 'assistant') turns.at(-1)?.steps.push({reply: i});
  });

  return turns;
}

/** What the user typed in a message, leaving out the context and reminders Rokura put before it. */
export function textOf(message: ContextMessage): string {
  return typedText(message);
}

/** Loads what the model was sent in a thread, and which turn is being looked at. Idle while `threadId` is null. */
export function useThreadContext(threadId: string | null) {
  const [context, setContext] = useState<ThreadContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState(0);
  // A turn to select once the context loads, counted from the last turn.
  const focus = useRef<number | null>(null);

  useEffect(() => {
    setContext(null);
    setError(null);
    if (!threadId) return;
    let live = true;
    host.getThreadContext(threadId).then(
      c => {
        if (!live) return;
        setContext(c);
        const count = turnsOf(c.messages).length;
        setSelected(clampTurn(count - 1 - (focus.current ?? 0), count));
        focus.current = null;
      },
      (err: Error) => live && setError(err.message),
    );

    return () => {
      live = false;
    };
  }, [threadId]);

  const turns = useMemo(
    () => (context ? turnsOf(context.messages) : []),
    [context],
  );

  /** Selects the turn with `turnsAfter` turns after it, now or once the context has loaded. */
  const selectFromEnd = useCallback(
    (turnsAfter: number) => {
      if (context)
        setSelected(clampTurn(turns.length - 1 - turnsAfter, turns.length));
      else focus.current = turnsAfter;
    },
    [context, turns],
  );

  return {context, error, turns, selected, setSelected, selectFromEnd};
}

function clampTurn(index: number, count: number): number {
  return Math.min(Math.max(index, 0), Math.max(count - 1, 0));
}
