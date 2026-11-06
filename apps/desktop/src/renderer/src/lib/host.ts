import type {
  LocalApi,
  PortableApi,
  RokuraApi,
} from '@rokura/protocol/host-api/ipc';

/** Puts a host in place of the desktop preload's, e.g. the web client's connection to a remote host. */
export function installHost(api: RokuraApi): void {
  window.rokura = api;
}

/**
 * The renderer's only way to reach the host. `host` has the calls every host serves, local or remote. `local()` has
 * the ones that need the user's own machine (native dialogs, terminals, dropped-file paths, dev tools) and returns
 * undefined when the host can't serve them, so features built on it check for it and hide themselves.
 *
 * Both read `window.rokura` when called, never while modules load: previews and tests install their mock after.
 */
export const host: PortableApi = new Proxy({} as PortableApi, {
  get: (_, key) => Reflect.get(window.rokura, key),
});

export const local = (): LocalApi | undefined =>
  window.rokura.capabilities?.local ? window.rokura : undefined;
