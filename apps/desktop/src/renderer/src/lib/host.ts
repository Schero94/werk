import type {
  LocalApi,
  PortableApi,
  N8nLoopApi,
} from '@n8n-loop/protocol/host-api/ipc';

/** Puts a host in place of the desktop preload's, e.g. the web client's connection to a remote host. */
export function installHost(api: N8nLoopApi): void {
  window.n8nLoop = api;
}

/**
 * The renderer's only way to reach the host. `host` has the calls every host serves, local or remote. `local()` has
 * the ones that need the user's own machine (native dialogs, terminals, dropped-file paths, dev tools) and returns
 * undefined when the host can't serve them, so features built on it check for it and hide themselves.
 *
 * Both read `window.n8nLoop` when called, never while modules load: previews and tests install their mock after.
 */
export const host: PortableApi = new Proxy({} as PortableApi, {
  get: (_, key) => {
    const value = Reflect.get(window.n8nLoop, key);
    if (typeof value !== 'function') return value;

    // Opening a thread shows it at once, before main has switched and sent its session (see useAppState).
    if (key === 'openThread')
      return (...args: unknown[]) => {
        window.dispatchEvent(
          new CustomEvent<string>(OPEN_THREAD_EVENT, {
            detail: args[0] as string,
          }),
        );

        return Reflect.apply(value, window.n8nLoop, args);
      };

    if (key !== 'newThread') return value;

    // Starting a thread on the draft already open pushes no new session, so tell the app to leave its pages itself.
    return (...args: unknown[]) => {
      window.dispatchEvent(new Event(NEW_THREAD_EVENT));

      return Reflect.apply(value, window.n8nLoop, args);
    };
  },
});

/** Fired on every `host.newThread` call, before it reaches the host. */
export const NEW_THREAD_EVENT = 'n8n-loop:new-thread';

/** Fired on every `host.openThread` call, before it reaches the host; `detail` is the thread's id. */
export const OPEN_THREAD_EVENT = 'n8n-loop:open-thread';

export const local = (): LocalApi | undefined =>
  window.n8nLoop.capabilities?.local ? window.n8nLoop : undefined;
