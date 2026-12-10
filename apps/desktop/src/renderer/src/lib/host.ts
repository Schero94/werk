import type {
  LocalApi,
  PortableApi,
  N8nLoopApi,
} from '@n8n-loop/protocol/host-api/ipc';
import {previewHttpUrl} from '@n8n-loop/protocol/host-api/preview';
import type {Placement} from '@n8n-loop/protocol/host-api/types';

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

    // Opening Overview or Board leaves any cover or thread page even when it is already open underneath, and cancels an
    // in-flight optimistic thread open so it doesn't swallow the incoming session.
    if (key === 'openOverview' || key === 'openBoard')
      return (...args: unknown[]) => {
        window.dispatchEvent(
          new CustomEvent<string>(
            key === 'openOverview' ? OPEN_OVERVIEW_EVENT : OPEN_BOARD_EVENT,
            {
              detail: args[0] as string,
            },
          ),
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

/** Fired on every `host.openOverview` call, before it reaches the host; `detail` is the project's id. */
export const OPEN_OVERVIEW_EVENT = 'n8n-loop:open-overview';

/** Fired on every `host.openBoard` call, before it reaches the host; `detail` is the project's id. */
export const OPEN_BOARD_EVENT = 'n8n-loop:open-board';

/** Fired when a remote host's event stream reconnects after a drop, so missed events can be caught up. */
export const HOST_RECONNECTED_EVENT = 'n8n-loop:host-reconnected';

export const local = (): LocalApi | undefined =>
  window.n8nLoop.capabilities?.local ? window.n8nLoop : undefined;

/**
 * Turns a `rokura-preview://` URL into one this browser can load. The Electron app registers `rokura-preview:`
 * directly; the web client loads the same files through the cloud server's `/_preview/` route.
 */
export const previewSrc = (url: string): string =>
  local() ? url : previewHttpUrl(url);

/** The calls for terminal tabs and their shells. */
export type TerminalApi = Pick<
  PortableApi,
  | 'getTabs'
  | 'openTerminalTab'
  | 'restartTab'
  | 'renameTab'
  | 'closeTab'
  | 'adoptTabs'
  | 'terminalSnapshot'
  | 'terminalWrite'
  | 'terminalResize'
  | 'terminalClear'
  | 'onTerminalData'
  | 'onTerminalExit'
  | 'onTabsChanged'
>;

/**
 * Terminals where a checkout is: any host opens them on a project's cloud machine; only a host on the user's own
 * computer (the desktop app) opens them there. Undefined where there can be none, so the terminal is hidden.
 */
export const terminals = (placement?: Placement): TerminalApi | undefined =>
  placement === 'cloud' || window.n8nLoop.capabilities?.local
    ? window.n8nLoop
    : undefined;
