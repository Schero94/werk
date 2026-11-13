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
  get: (_, key) => Reflect.get(window.n8nLoop, key),
});

export const local = (): LocalApi | undefined =>
  window.n8nLoop.capabilities?.local ? window.n8nLoop : undefined;
