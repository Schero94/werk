import {hostTerminalCall} from '@n8n-loop/protocol/host-api/capabilities';
import type {N8nLoopApi} from '@n8n-loop/protocol/host-api/ipc';
import {
  invokeChannels,
  pushChannels,
} from '@n8n-loop/protocol/host-api/ipc-channels';
import {RpcPeer} from '@n8n-loop/protocol/host-api/port-rpc';
import {
  type WorkspaceUpdate,
  workspaceClient,
} from '@n8n-loop/protocol/host-api/workspace-delta';
import {
  contextBridge,
  type IpcRendererEvent,
  ipcRenderer,
  webUtils,
} from 'electron';

import {
  HOST_PORT_CHANNEL,
  HOST_PORT_REQUEST,
  MAIN_CALLS,
  MOVING_DATA_ARG,
  SERVER_ARG,
} from '../shared/main-calls';

const api: Record<string, unknown> = {
  platform: process.platform,
  // The desktop app's host runs on the user's machine: in main, or in the local server main started.
  capabilities: {local: true},
  pathForFile: (file: File) => webUtils.getPathForFile(file),
  movingData: process.argv.includes(MOVING_DATA_ARG),
};

type Listener = (payload: unknown) => void;

/**
 * Hands a push to its listeners; session events come batched into arrays (packages/host/src/event-batcher.ts), and the
 * workspace as changes, which listeners get applied (packages/protocol/src/host-api/workspace-delta.ts).
 */
function deliver(name: string, payload: unknown, listener: Listener): void {
  if (name === 'workspaceChanged')
    void workspace.received(payload as WorkspaceUpdate).then(listener);
  else if (name === 'event' && Array.isArray(payload))
    for (const p of payload) listener(p);
  else listener(payload);
}

/**
 * With the local server on, the host runs in its own process and this page talks to it over a port main hands over;
 * only main's own calls (terminals, the browser, find, dev data, updates) still go through main.
 */
const server = process.argv.includes(SERVER_ARG);
const mainCalls = new Set<string>(MAIN_CALLS);
const serverListeners = new Map<string, Set<Listener>>();
let peer: RpcPeer | undefined;
let whenConnected: Array<() => void> = [];

if (server) {
  ipcRenderer.on(HOST_PORT_CHANNEL, (e: IpcRendererEvent) => {
    const [port] = e.ports;
    if (!port) return;
    // A new port means the server was replaced; calls still waiting on the old one fail rather than hang.
    peer?.close();
    const next = new RpcPeer(
      {post: message => port.postMessage(message)},
      undefined,
      (name, payload) => {
        for (const listener of serverListeners.get(name) ?? [])
          deliver(name, payload, listener);
      },
    );

    port.onmessage = message => next.receive(message.data);
    peer = next;
    const waiting = whenConnected;
    whenConnected = [];
    for (const go of waiting) go();
  });

  ipcRenderer.send(HOST_PORT_REQUEST);
}

function callServer(name: string, args: unknown[]): Promise<unknown> {
  if (peer) return peer.call(name, args);

  // Calls made before the port arrives wait for it, in order.
  return new Promise<void>(resolve => whenConnected.push(resolve)).then(() =>
    (peer as RpcPeer).call(name, args),
  );
}

for (const [name, channel] of Object.entries(invokeChannels)) {
  api[name] = !server
    ? (...args: unknown[]) => ipcRenderer.invoke(channel, ...args)
    : !mainCalls.has(name)
      ? (...args: unknown[]) => callServer(name, args)
      : // This computer's terminals are main's; a cloud machine's are the server's.
        (...args: unknown[]) =>
          hostTerminalCall(name, args)
            ? callServer(name, args)
            : ipcRenderer.invoke(channel, ...args);
}

const workspace = workspaceClient(cursor =>
  (api.getWorkspaceChanges as (c: unknown) => Promise<never>)(cursor),
);

api.getWorkspace = () => workspace.get();

for (const [name, channel] of Object.entries(pushChannels)) {
  api[`on${name[0]!.toUpperCase()}${name.slice(1)}`] = (listener: Listener) => {
    // Main pushes what it owns (terminals, tabs, the browser, updates); with the server on, the host's come on the port.
    const handler = (_e: IpcRendererEvent, payload: unknown) =>
      deliver(name, payload, listener);

    ipcRenderer.on(channel, handler);
    let fromServer = serverListeners.get(name);
    if (!fromServer) serverListeners.set(name, (fromServer = new Set()));
    fromServer.add(listener);

    return () => {
      ipcRenderer.removeListener(channel, handler);
      serverListeners.get(name)?.delete(listener);
    };
  };
}

contextBridge.exposeInMainWorld('n8nLoop', api as N8nLoopApi);
