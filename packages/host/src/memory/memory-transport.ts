import {pushCapability} from '@n8n-loop/protocol/host-api/capabilities';
import type {
  InvokeName,
  InvokeResult,
  Pushes,
} from '@n8n-loop/protocol/host-api/ipc';

import type {DispatchOptions, Dispatcher} from '../dispatcher.ts';
import type {HostEvents, PushName} from '../events.ts';

export interface HostClient {
  invoke<K extends InvokeName>(
    name: K,
    ...args: unknown[]
  ): Promise<InvokeResult<K>>;
  on<K extends PushName>(
    name: K,
    listener: (payload: Pushes[K]) => void,
  ): () => void;
  close(): void;
}

/**
 * A client connected in the same process, with everything copied as if it had crossed a wire: what a WebSocket client
 * will see, without the socket. Used in tests to prove the host doesn't depend on Electron IPC.
 */
export function connectInMemory(
  dispatcher: Dispatcher,
  events: HostEvents,
  options: DispatchOptions = {},
): HostClient {
  const listeners = new Map<PushName, Set<(payload: unknown) => void>>();
  const unsubscribe = events.subscribe((name, payload) => {
    if (options.remote && pushCapability(name) === 'local-only') return;
    const set = listeners.get(name);
    if (!set?.size) return;
    const copy = structuredClone(payload);
    for (const listener of set) listener(copy);
  });

  return {
    async invoke(name, ...args) {
      const result = await dispatcher.call(
        name,
        structuredClone(args),
        options,
      );

      return structuredClone(result) as never;
    },
    on(name, listener) {
      const set = listeners.get(name) ?? new Set();
      set.add(listener as (payload: unknown) => void);
      listeners.set(name, set);

      return () => set.delete(listener as (payload: unknown) => void);
    },
    close: unsubscribe,
  };
}
