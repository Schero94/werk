import type {CoreEvent} from '@n8n-loop/protocol';
import {useSyncExternalStore} from 'react';

import {
  type Action,
  emptyTranscript,
  reduce,
  type Transcript,
} from '@/features/transcript';

/** Events that only grow text already on screen: a reply being written, a tool's output streaming. */
const STREAMED = new Set<CoreEvent['type']>(['assistant.delta', 'tool.output']);

/** Whether an action only streams text, so nothing outside the transcript itself needs to see it straight away. */
export function onlyStreams(action: Action): boolean {
  return (
    action.type === 'events' && action.events.every(e => STREAMED.has(e.type))
  );
}

/**
 * The open thread's transcript, outside React state, so streamed tokens re-render only the transcript view that
 * subscribes to it, not the whole app shell.
 */
export class TranscriptStore {
  private state: Transcript = emptyTranscript;
  private readonly listeners = new Set<() => void>();

  get = (): Transcript => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);

    return () => this.listeners.delete(listener);
  };

  dispatch(action: Action): Transcript {
    this.state = reduce(this.state, action);
    for (const listener of this.listeners) listener();

    return this.state;
  }
}

/** The live transcript, re-rendering on every applied frame of events. */
export function useLiveTranscript(store: TranscriptStore): Transcript {
  return useSyncExternalStore(store.subscribe, store.get);
}
